"""Read verified Part II citations from the qualified Part III commencement table."""

from collections import defaultdict
from datetime import date
import re
import subprocess
import unicodedata


MAX_TRAILING_PAGES = 16
MAX_SECTION_BYTES = 512 * 1024
REFERENCE = re.compile(r"(?:(SI|TR)/(\d{4})-([1-9]\d{0,5})|Vol\.\s+([1-9]\d{0,5}),\s+p\.\s+([1-9]\d{0,5}))")
SECTIONS = {
    "en": ("orders and proclamations relating to the coming into force of acts", "Canada Gazette", "Part II", "SI"),
    "fr": ("décrets et proclamations ayant trait à l'entrée en vigueur des lois", "Gazette du Canada", "Partie II", "TR"),
}
MONTHS = {
    "en": "january february march april may june july august september october november december".split(),
    "fr": "janvier février mars avril mai juin juillet août septembre octobre novembre décembre".split(),
}
CONTINUATIONS = {"en": {"continued": "continued", "concluded": "end"},
                 "fr": {"suite": "continued", "fin": "end"}}
AMENDMENT_LABEL = {"en": "as amended by", "fr": "modifié par"}


def reference_pages(pdf):
    metadata = subprocess.run(["pdfinfo", "-"], input=pdf, capture_output=True, timeout=30)
    count = re.search(rb"^Pages:\s*([1-9]\d{0,4})\s*$", metadata.stdout, re.M)
    if metadata.returncode or count is None:
        raise ValueError("Could not identify the Part III PDF page count")
    last_page = int(count[1])
    first_page = max(1, last_page - MAX_TRAILING_PAGES + 1)
    extracted = subprocess.run(
        ["pdftotext", "-f", str(first_page), "-l", str(last_page), "-layout", "-", "-"],
        input=pdf, capture_output=True, timeout=30,
    )
    if extracted.returncode or not 0 < len(extracted.stdout) <= MAX_SECTION_BYTES:
        raise ValueError("The Part III reference pages could not be extracted within bounds")
    pages = extracted.stdout.decode("utf-8").split("\f")
    if not pages[-1].strip():
        pages.pop()
    if len(pages) != last_page - first_page + 1:
        raise ValueError("The Part III trailing-page extraction is incomplete")
    return first_page, pages


def table_period(label, language, page):
    parts = re.split(r"\s+[—–-]\s+", label.strip().casefold().replace(",", ""))
    continuation = CONTINUATIONS[language].get(parts[-1])
    if continuation:
        parts.pop()
    if language == "en" and len(parts) == 1:
        parts = re.split(r"\s+to\s+", parts[0])
    try:
        bounds = []
        for label in parts:
            first, second, year = label.split()
            day, month = (second, first) if first in MONTHS[language] else (first, second)
            if not re.fullmatch(r"\d{4}", year) or (day.endswith("er") and (language, day) != ("fr", "1er")):
                raise ValueError()
            bounds.append(date(int(year), MONTHS[language].index(month) + 1, int(day.removesuffix("er"))))
        start, end = bounds
        if start > end:
            raise ValueError()
    except ValueError as exc:
        raise ValueError(f"Invalid {language} Part III table reporting period on PDF page {page}") from exc
    return (start, end), continuation


def page_citations(lines, language, page, *, printed_page):
    _, label, part, prefix = SECTIONS[language]
    header = [(index, line.rindex(label)) for index, line in enumerate(lines[2:6], 2) if line.endswith(label)]
    subheading = [index for index, line in enumerate(lines[2:7], 2) if line.endswith(part)]
    if (len(lines) < 6 or len(header) != 1 or len(subheading) != 1 or header[0][0] >= subheading[0]
            or header[0][1] <= 3 or lines[-1].strip() != str(printed_page)):
        raise ValueError(f"Missing or unexpected {language} Part III reference table on PDF page {page}")
    pending = None
    expect_amending_registration = False
    citations = []
    # The right column is independent of the provision text and date it sits beside.
    for line in lines[subheading[0] + 1:-1]:
        cell = line[header[0][1] - 3:].strip()
        if not cell:
            continue
        if cell.casefold() == AMENDMENT_LABEL[language]:
            if pending or not citations or expect_amending_registration:
                raise ValueError(f"Misplaced Part II amendment label on {language} PDF page {page}")
            expect_amending_registration = True
            continue
        match = REFERENCE.fullmatch(cell)
        if match is None:
            raise ValueError(f"Unrecognized Part II reference column on {language} PDF page {page}")
        display_prefix, year, number, volume, part_two_page = match.groups()
        if display_prefix is not None:
            if pending or display_prefix != prefix or int(year) < 1:
                raise ValueError(f"Unpaired or invalid {language} Part II registration on PDF page {page}")
            pending = int(year), int(number)
            expect_amending_registration = False
        else:
            if pending is None:
                raise ValueError(f"Unpaired or invalid {language} Part II coordinate on PDF page {page}")
            citations.append((*pending, int(volume), int(part_two_page)))
            pending = None
    if pending or expect_amending_registration or not citations:
        raise ValueError(f"Incomplete {language} Part II citations on PDF page {page}")
    return citations


def parse_references(first_page, pages):
    titles = {section[0]: language for language, section in SECTIONS.items()}
    table_pages = {language: [] for language in SECTIONS}
    physical_pages = []
    for page, markup in enumerate(pages, first_page):
        lines = [line.rstrip() for line in unicodedata.normalize("NFKC", markup).splitlines() if line.strip()]
        if not lines:
            continue
        title = lines[0].strip().casefold().replace("’", "'").rstrip(" —–-:")
        if title in titles:
            table_pages[titles[title]].append((page, lines))
            physical_pages.append(page)
    if not all(table_pages.values()):
        raise ValueError(f"No supported bilingual Part III reference table in the final {MAX_TRAILING_PAGES} PDF pages")
    grouped = [page for group in table_pages.values() for page, _ in group]
    if grouped != physical_pages or grouped != list(range(physical_pages[0], physical_pages[-1] + 1)):
        raise ValueError("The bilingual Part III reference table pages are incomplete or out of order")

    periods = set()
    citations = {language: defaultdict(list) for language in SECTIONS}
    for language, group in table_pages.items():
        for printed_page, (page, lines) in enumerate(group, 1):
            if len(lines) < 2:
                raise ValueError(f"Incomplete {language} Part III reference table on PDF page {page}")
            period, continuation = table_period(lines[1], language, page)
            expected = None if printed_page == 1 else "end" if printed_page == len(group) else "continued"
            if continuation != expected:
                raise ValueError(f"Unexpected {language} Part III table continuation on PDF page {page}")
            periods.add(period)
            for citation in page_citations(lines, language, page, printed_page=printed_page):
                citations[language][citation].append(page)
    if len(periods) != 1:
        raise ValueError("The Part III reference table reporting period changes between pages or languages")

    counts = {language: {citation: len(pages) for citation, pages in by_citation.items()}
              for language, by_citation in citations.items()}
    english, french = counts["en"], counts["fr"]
    if english != french:
        differing = sorted(citation for citation in english.keys() | french.keys()
                           if english.get(citation) != french.get(citation))
        year, number, _, _ = differing[0]
        raise ValueError(f"English and French Part III Part II citation counts or coordinates disagree for SI/{year}-{number}")
    if len({citation[:2] for citation in english}) != len(english):
        raise ValueError("A Part II registration has conflicting coordinates in the Part III table")

    references = []
    for year, number, volume, page in sorted(english):
        citation = year, number, volume, page
        references.append({"registrationNumber": f"SI/{year}-{number}", "partTwoVolume": volume, "partTwoPage": page,
                           "physicalPages": {language: sorted(set(by_citation[citation]))
                                             for language, by_citation in citations.items()},
                           "occurrencesPerLanguage": english[citation]})
    return {"referenceCount": len(references), "occurrencesPerLanguage": sum(english.values()), "references": references}


def commencement_references(issue, pdf):
    return {"pdfUrl": issue["pdfUrl"], "pdfSha256": issue["pdfSha256"], **parse_references(*reference_pages(pdf))}
