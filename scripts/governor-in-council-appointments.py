#!/usr/bin/env python3
"""Archive the bilingual federal appointments index and a bounded CER profile sample."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import parse_qsl, urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "governor-in-council-appointments"
ORIGIN = "https://federal-organizations.canada.ca"
ORIGINS = {"en": ORIGIN, "fr": "https://organisations-federales.canada.ca"}
INDEXES = {lang: f"{origin}/gindex.php?lang={lang}" for lang, origin in ORIGINS.items()}
CER = "CER"
MAX_HTML = 3 * 1024 * 1024


def policy(url):
    if url in INDEXES.values(): return MAX_HTML
    p = urlsplit(url)
    q = dict(parse_qsl(p.query, keep_blank_values=True))
    if (p.scheme == "https" and p.netloc in {urlsplit(origin).netloc for origin in ORIGINS.values()} and p.path == "/profil.php"
            and q.get("OrgID") and q.get("lang") in ("en", "fr") and q.get("wbdisable") == "true"
            and len(parse_qsl(p.query)) == 3 and not p.fragment): return MAX_HTML
    raise ValueError(f"Unexpected appointments publisher URL: {url}")


def fetch(url):
    limit = policy(url)
    r = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
                        "--connect-timeout", "5", "--max-time", "20", "--max-filesize", str(limit), "--fail",
                        "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url], capture_output=True, timeout=23)
    lines = r.stderr.decode("utf8", "replace").strip().splitlines()
    status, _, typ = (lines[-1] if lines else "").partition(" ")
    if r.returncode or status != "200" or typ.partition(";")[0].lower().strip() != "text/html" or not 0 < len(r.stdout) <= limit:
        raise OSError(f"Appointments source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout


def norm(s): return " ".join((s or "").split())


def page(body, lang):
    if not 0 < len(body) <= MAX_HTML:
        raise ValueError("Empty, unsafe, or oversized appointments page")
    text = body.decode("utf-8-sig", errors="surrogateescape")
    # The public index mixes UTF-8 with isolated historical Latin-1 bytes.
    text = "".join(chr(ord(char) - 0xDC00) if 0xDC80 <= ord(char) <= 0xDCFF else char for char in text)
    root = tree(text)
    html = root.find(lambda n: n.tag == "html")
    if html and html.attrs.get("lang") and html.attrs["lang"].split("-", 1)[0] != lang:
        raise ValueError("Appointments page language conflicts with requested edition")
    return root


def org_id(href, lang):
    u = urlsplit(urljoin(ORIGINS[lang] + "/", href)); q = parse_qsl(u.query, keep_blank_values=True)
    d = dict(q)
    if (u.scheme != "https" or u.netloc != urlsplit(ORIGINS[lang]).netloc or u.path != "/profil.php"
            or (u.fragment and not re.fullmatch(r"PersonID_[A-Fa-f0-9-]{36}", u.fragment))
            or len(q) != len(d) or set(d) - {"OrgID", "lang", "wbdisable"} or d.get("lang") != lang
            or ("wbdisable" in d and d["wbdisable"] != "true") or not re.fullmatch(r"[A-Za-z0-9_-]+", d.get("OrgID", ""))):
        raise ValueError("Index contains an invalid organization profile link")
    return d["OrgID"]


def index_records(body, lang):
    root = page(body, lang); rows = []
    for a in root.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        href = a.attrs["href"]
        if "profil.php" not in href: continue
        ident = org_id(href, lang)
        profile_url = urljoin(ORIGINS[lang] + "/", href).split("#", 1)[0]
        rows.append({"organizationId": ident, "language": lang, "organization": norm(a.text()), "profileUrl": profile_url})
    if not rows: raise ValueError(f"Appointments index has no organization profiles ({lang})")
    return list({r["organizationId"]: r for r in reversed(rows)}.values())


def profile_records(body, lang, ident, *, legacy=False):
    root = page(body, lang)
    out = []
    vacancies = []
    for table in root.findall(lambda n: n.tag == "table"):
        trs = table.findall(lambda n: n.tag == "tr")
        matrix = [[norm(c.text()) for c in tr.findall(lambda n: n.tag in ("th", "td"))] for tr in trs]
        headers = " ".join(matrix[0]).lower() if matrix else ""
        if not (("name" in headers or "nom" in headers) and ("tenure" in headers or "condition" in headers) and ("appointment" in headers or "nomination" in headers)): continue
        caption = table.find(lambda n: n.tag == "caption")
        for cells in matrix[1:]:
            if not cells:
                continue
            vacancy = re.match(r"(?i)^(?:vacant|vacance|poste vacant)\b", cells[0]) if legacy else (
                len(cells) == 1 and re.fullmatch(
                r"(?i)(?:(?:\d+ )?vacant(?: positions?)?|vacance|(?:\d+ )?postes? vacants?)",
                cells[0],
                )
            )
            if vacancy:
                vacancies.append({"office": caption.text() if caption else None, "publisherText": cells[0]})
                continue
            if len(cells) not in (6, 7) or not cells[0]:
                raise ValueError("Unexpected appointments table row")
            out.append({"incumbent": cells[0], "publicOffice": caption.text() if caption else None,
                        "appointmentType": cells[1], "tenure": cells[2], "currentAppointmentDate": cells[3],
                        "currentExpiryDate": cells[4], "originalAppointmentDate": cells[5],
                        "futureAppointmentDate": cells[6] if len(cells) == 7 else None})

    def labelled_value(labels):
        heading = root.find(lambda node: node.tag == "h2" and norm(node.text()) in labels)
        if heading:
            siblings = heading.parent.children
            index = siblings.index(heading) + 1
            if index < len(siblings) and siblings[index].tag == "div":
                return norm(siblings[index].text())
        return None

    return {"organizationId": ident, "language": lang,
            "responsibleMinister": labelled_value(("Responsible Minister(s)", "Ministre(s) responsables")),
            "enablingInstrument": labelled_value(("Enabling Instrument(s)", "Instrument(s) habilitant(s)")),
            "appointments": out, "displayedVacancies": vacancies}


def collect(_session, acquire, *, legacy=False):
    indexes = {}; records = []; gaps = []; profile_counts = {}
    organizations = {}
    for lang, url in INDEXES.items():
        rows = index_records(acquire(url), lang); indexes[lang] = {"url": url, "organizations": len(rows)}
        organizations[lang] = {row["organizationId"] for row in rows}
        records.extend(rows)
    if not legacy and organizations["en"] != organizations["fr"]:
        raise ValueError("Appointments index organization IDs differ between editions")
    # Profile coverage is intentionally bounded to the CER profile, evidenced by the index link.
    cer_links = [r for r in records if r["organizationId"] == CER]
    for lang in ("en", "fr"):
        if not any(r["language"] == lang for r in cer_links):
            gaps.append({"organizationId": CER, "language": lang, "reason": "profile-not-linked-from-index"}); continue
        url = f"{ORIGINS[lang]}/profil.php?OrgID={CER}&lang={lang}&wbdisable=true"
        try:
            detail = profile_records(acquire(url), lang, CER, legacy=legacy)
            if not legacy and (not detail["appointments"] or not detail["responsibleMinister"] or not detail["enablingInstrument"]):
                raise ValueError("CER profile lacks appointment rows or statutory responsibility")
            records.append({"recordType": "profile", "sourceUrl": url, **detail})
            profile_counts[lang] = {"appointments": len(detail["appointments"]), "status": "archived"}
        except (OSError, ValueError) as e:
            gaps.append({"url": url, "reason": "profile-unavailable", "detail": str(e)[:400]})
            profile_counts[lang] = {"status": "unavailable"}
    scope = ("bilingual index snapshots; profile details are bounded and opportunistic" if legacy
             else "bilingual organization indexes and the bounded CER profile pair")
    return {"schemaVersion": 1 if legacy else 2, "collection": COLLECTION,
            "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "indexes": indexes, "scope": {"languages": ["en", "fr"], "profileOrganizationIds": [CER], "completeAppliesTo": scope},
            "coverage": {"indexOrganizations": {k: v["organizations"] for k, v in indexes.items()}, "indexComplete": True,
                          "profileCoverage": profile_counts, "profileGaps": gaps, "complete": legacy or not gaps}, "records": records}


def verify_archive(output):
    raw = output.read_bytes(); packet = json.loads(raw); root = output.parent / "sources"; digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw: raise ValueError("Manifest differs from archived inventory")
    receipts = {x["url"]: x for x in packet["sources"]}; gaps = {x.get("url"): x.get("detail", "") for x in packet["coverage"]["profileGaps"]}
    def replay(url):
        limit = policy(url); receipt = receipts.pop(url, None)
        if receipt is None:
            if url in gaps: raise OSError(gaps[url])
            raise ValueError(f"Missing source receipt: {url}")
        key, size = receipt["sha256"], receipt["bytes"]; path = root / "objects" / key[:2] / key
        if not re.fullmatch(r"[a-f0-9]{64}", key) or not 0 < size <= limit or path.is_symlink() or not path.is_file() or path.stat().st_size != size: raise ValueError(f"Invalid source object: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key: raise ValueError(f"Source hash mismatch: {url}")
        return body
    expected = collect(None, replay, legacy=packet["schemaVersion"] == 1)
    expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {k: v for k, v in packet.items() if k != "sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    p = argparse.ArgumentParser(description=__doc__); g = p.add_mutually_exclusive_group(required=True); g.add_argument("--output", type=Path); g.add_argument("--verify-archive", type=Path); a = p.parse_args()
    try:
        result = verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output, None, collect, fetch)
        print(json.dumps(result if a.verify_archive else result["coverage"]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as e: p.error(str(e))


if __name__ == "__main__": main()
