#!/usr/bin/env python3
"""Archive CIHR's bilingual advance notices and ResearchNet indexes."""
import argparse
from datetime import date, datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urljoin, urlsplit, parse_qs

from lib.parliament_intake import archive_inventory, replay_inventory
from lib.html_tree import cls, tree

COLLECTION = "cihr-funding-opportunities"
ARCHIVED_COLLECTION = "cihr-archived-opportunities"
CIHR = {"en": "https://cihr-irsc.gc.ca/e/51605.html", "fr": "https://cihr-irsc.gc.ca/f/51605.html"}
RN = {"en": "https://www.researchnet-recherchenet.ca/rnr16/srch.do?all=1&language=E&masterList=true&org=CIHR&search=true&sort=program&view=currentOpps",
      "fr": "https://www.researchnet-recherchenet.ca/rnr16/srch.do?all=1&language=F&masterList=true&org=CIHR&search=true&sort=program&view=currentOpps"}
HOSTS = {"cihr-irsc.gc.ca", "www.researchnet-recherchenet.ca"}
LIMIT = 3 * 1024 * 1024
ARCHIVE_SEARCH = "https://www.researchnet-recherchenet.ca/rnr16/srch.do"
ARCHIVE_QUERY = "search=true&org=CIHR&view=browseArchive&browseArc=true"
ARCHIVE_LABELS = {
    "en": (r"Search Results (\d+) - (\d+) of (\d+) for:\s*CIHR\b", "ARCHIVED", "TBD", "Program Launch Date"),
    "fr": (r"Résultats de la recherche (\d+) - (\d+) de (\d+) pour:\s*CIHR\b", "ARCHIVÉ", "À déterminer", "Date de lancement du programme"),
}

def policy(url):
    if url in (*CIHR.values(), *RN.values()): return LIMIT
    p=urlsplit(url)
    if p.scheme=="https" and p.hostname in HOSTS and p.path.endswith((".html", ".do")): return LIMIT
    raise ValueError(f"Unexpected CIHR source URL: {url}")

# --- publisher TLS chain -----------------------------------------------------
# The ResearchNet leaf is served without its issuer (upstream misconfiguration,
# reported to the publisher): CN=researchnet-recherchenet.ca, issued by
# "Entrust OV TLS Issuing RSA CA 2". The leaf's AIA names the official
# intermediate over http; we only ever fetch it over HTTPS. The verified copy is
# pinned here with its sha256 and used as an extra trust anchor beside the system
# roots. Certificate verification is never disabled and http is never accepted.
CA_DIR = Path(__file__).resolve().parent / "lib" / "publisher-ca"
PINNED_INTERMEDIATE = CA_DIR / "EntrustOVTLSIssuingRSACA2.crt"
PINNED_INTERMEDIATE_SHA256 = "f4c06e249e484bb5916da3914674bee41ce139595954f68700bead86fba51822"
INTERMEDIATE_URL = "https://crt.sectigo.com/EntrustOVTLSIssuingRSACA2.crt"
INTERMEDIATE_HOST = "crt.sectigo.com"
INTERMEDIATE_LIMIT = 64 * 1024
SYSTEM_CA_PATHS = ("/etc/ssl/certs/ca-certificates.crt", "/etc/ssl/cert.pem", "/etc/pki/tls/certs/ca-bundle.crt")


def _openssl(*args, data=None):
    result = subprocess.run(("openssl", *args), input=data, capture_output=True, timeout=60)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).decode("utf-8", "replace").strip()[-300:]
        raise OSError(f"openssl {args[0]} failed: {detail}")
    return result.stdout


def pem_certificate(body):
    """Normalise a DER or PEM certificate to one PEM block."""
    if body.lstrip().startswith(b"-----BEGIN CERTIFICATE-----"):
        return body if body.endswith(b"\n") else body + b"\n"
    return _openssl("x509", "-inform", "DER", "-outform", "PEM", data=body)


def fetch_intermediate(url=INTERMEDIATE_URL):
    """Fetch the AIA intermediate over HTTPS only, with the system trust store."""
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname != INTERMEDIATE_HOST:
        raise ValueError(f"Refusing a non-HTTPS or unexpected intermediate source: {url}")
    result = subprocess.run(
        ("curl", "--disable", "--silent", "--show-error", "--proto", "=https",
         "--connect-timeout", "8", "--max-time", "24", "--max-filesize", str(INTERMEDIATE_LIMIT), "--fail", url),
        capture_output=True, timeout=27,
    )
    if result.returncode != 0 or not 0 < len(result.stdout) <= INTERMEDIATE_LIMIT:
        raise OSError(f"The publisher intermediate is unavailable over HTTPS: {url} (curl exit {result.returncode})")
    return pem_certificate(result.stdout)


def verify_intermediate(leaf, intermediate):
    """The intermediate must be exactly the leaf's issuer: same DN and a valid
    signature over the leaf by the intermediate's public key."""
    with tempfile.TemporaryDirectory() as directory:
        leaf_path = Path(directory) / "leaf.pem"
        issuer_path = Path(directory) / "issuer.pem"
        leaf_path.write_bytes(pem_certificate(leaf))
        issuer_path.write_bytes(pem_certificate(intermediate))
        leaf_issuer = _openssl("x509", "-in", str(leaf_path), "-noout", "-issuer").decode().strip().removeprefix("issuer=")
        subject = _openssl("x509", "-in", str(issuer_path), "-noout", "-subject").decode().strip().removeprefix("subject=")
        if leaf_issuer != subject:
            raise OSError(f"The pinned intermediate is not the leaf issuer: {leaf_issuer!r} != {subject!r}")
        result = subprocess.run(("openssl", "verify", "-partial_chain", "-trusted", str(issuer_path), str(leaf_path)),
                                capture_output=True, text=True, timeout=60)
        if result.returncode != 0:
            raise OSError("The intermediate does not verify the leaf signature: " + (result.stderr or result.stdout).strip()[-300:])
    return True


def publisher_leaf(url):
    parsed = urlsplit(url)
    result = subprocess.run(("openssl", "s_client", "-connect", f"{parsed.hostname}:443",
                             "-servername", parsed.hostname, "-showcerts"),
                            input=b"", capture_output=True, timeout=60)
    certs = re.findall(rb"-----BEGIN CERTIFICATE-----.*?-----END CERTIFICATE-----", result.stdout, re.S)
    if not certs:
        raise OSError(f"Could not read the publisher certificate chain: {url}")
    return certs[0] + b"\n"


def system_ca_bundle():
    for candidate in (os.environ.get("SSL_CERT_FILE"), *SYSTEM_CA_PATHS):
        if candidate and Path(candidate).is_file():
            return Path(candidate).read_bytes()
    raise OSError("No system CA bundle found; refusing to continue without full verification")


_BUNDLE = None


def completed_bundle(url):
    """System roots plus the pinned intermediate, after verifying it against the
    live leaf. Fails closed when the pin, the leaf or the issuer disagrees."""
    global _BUNDLE
    if _BUNDLE is not None:
        return _BUNDLE
    if not PINNED_INTERMEDIATE.is_file():
        raise OSError(f"The pinned publisher intermediate is absent: {PINNED_INTERMEDIATE}")
    intermediate = PINNED_INTERMEDIATE.read_bytes()
    digest = sha256(intermediate).hexdigest()
    if digest != PINNED_INTERMEDIATE_SHA256:
        raise OSError(f"The pinned publisher intermediate digest changed: {digest}")
    verify_intermediate(publisher_leaf(url), intermediate)
    handle, name = tempfile.mkstemp(prefix="cihr-ca-", suffix=".pem")
    with os.fdopen(handle, "wb") as bundle:
        bundle.write(system_ca_bundle().rstrip(b"\n") + b"\n" + pem_certificate(intermediate))
    _BUNDLE = Path(name)
    return _BUNDLE


def fetch(url):
    limit = policy(url)
    bundle = None
    for _ in range(3):
        extra = ("--cacert", str(bundle)) if bundle else ()
        result = subprocess.run(
            ("curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https",
             "--connect-timeout", "8", "--max-time", "24", "--max-filesize", str(limit), "--fail", *extra,
             "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url),
            capture_output=True, timeout=27,
        )
        lines = result.stderr.decode("utf-8", "replace").strip().splitlines()
        status, _, media = (lines[-1] if lines else "").partition(" ")
        if (result.returncode == 0 and status == "200" and media.partition(";")[0].lower() == "text/html"
                and 0 < len(result.stdout) <= limit):
            return result.stdout
        if result.returncode in (60, 77) and bundle is None:
            # Incomplete publisher chain: complete it with the verified pinned issuer, keeping full verification.
            bundle = completed_bundle(url)
            continue
        if result.returncode not in (6, 7, 28, 52, 56):
            break
    detail = lines[0] if len(lines) > 1 else f"curl exit {result.returncode}"
    raise OSError(f"CIHR source unavailable or invalid: {url} (HTTP {status or 'no response'}, {detail})")

def norm(s): return " ".join((s or "").split())
def safe_url(url):
    p=urlsplit(url); return p.scheme=="https" and p.hostname in HOSTS and not p.fragment

def document(body):
    if not 0 < len(body) <= LIMIT:
        raise ValueError("Empty or oversized CIHR source")
    return tree(body.decode("utf-8-sig"))


def parse_cihr(body, lang, index_url):
    root = document(body)
    notices = {}
    for panel_id, state in (("details-panel1", "preview"), ("details-panel2", "published-notice")):
        panel = root.find(lambda node: node.tag == "details" and node.attrs.get("id") == panel_id)
        if panel is None:
            raise ValueError(f"CIHR notice section is absent: {panel_id} ({lang})")
        for anchor in panel.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
            url = urljoin(index_url, anchor.attrs["href"])
            ident = re.fullmatch(r"/[ef]/(\d+)\.html", urlsplit(url).path)
            title = norm(anchor.text())
            if not ident or not safe_url(url) or urlsplit(url).hostname != "cihr-irsc.gc.ca" or not title:
                raise ValueError(f"Unexpected CIHR notice link in {panel_id}")
            key = ident[1]
            if key in notices:
                raise ValueError(f"Duplicate CIHR notice {key}")
            notices[key] = {"title": title, "url": url, "noticeState": state}
    if not notices:
        raise ValueError(f"CIHR notice index is empty ({lang})")
    return notices


def parse_rn(body, lang, index_url):
    rows = {}
    for tr in document(body).findall(lambda node: node.tag == "tr"):
        cells = tr.findall(lambda node: node.tag == "td")
        if len(cells) != 3:
            continue
        anchor = cells[0].find(lambda node: node.tag == "a" and node.attrs.get("href"))
        if not anchor:
            continue
        url = urljoin(index_url, anchor.attrs["href"])
        parsed = urlsplit(url)
        ids = parse_qs(parsed.query).get("prog", [])
        if (not safe_url(url) or parsed.hostname != "www.researchnet-recherchenet.ca"
                or parsed.path != "/rnr16/vwOpprtntyDtls.do" or len(ids) != 1 or not ids[0].isdigit()):
            continue
        deadlines = [norm(cell.text()) for cell in cells[1:]]
        row = {"title": norm(anchor.text()), "url": url, "registrationOrLetterOfIntentText": deadlines[0],
               "applicationDeadlineText": deadlines[1]}
        if ids[0] in rows and row != rows[ids[0]]:
            raise ValueError(f"Conflicting ResearchNet opportunity {ids[0]} ({lang})")
        rows[ids[0]] = row
    if not rows:
        raise ValueError(f"No current ResearchNet opportunities parsed ({lang})")
    return rows


def notice_detail(body, url):
    doc = document(body)
    main = doc.find(lambda node: node.tag == "main") or doc
    ids = set()
    for anchor in main.findall(lambda node: node.tag == "a" and node.attrs.get("href")):
        target = urlsplit(urljoin(url, anchor.attrs["href"]))
        if target.scheme != "https" or target.hostname != "www.researchnet-recherchenet.ca":
            continue
        ids.update(ident for ident in parse_qs(target.query).get("prog", []) if ident.isdigit())
    terms = ("application deadline", "registration deadline", "date limite de présentation",
             "date limite d'inscription", "date limite d’inscription", "date limite de réception")
    estimates = [norm(x.text()) for x in main.findall(lambda n: n.tag in ("li", "p"))
                 if norm(x.text()).casefold().startswith(terms)]
    return {"linkedProgramId": next(iter(ids)) if len(ids) == 1 else None,
            "noticeDateStatements": list(dict.fromkeys(estimates)), "sourceSha256": sha256(body).hexdigest()}


def researchnet_main(body, lang):
    doc = document(body)
    html = doc.find(lambda node: node.tag == "html")
    main = doc.find(lambda node: node.tag == "main")
    if main is None or html is None or html.attrs.get("lang") != lang:
        raise ValueError(f"Missing or wrong-language ResearchNet publication ({lang})")
    return main


def parse_archive_results(body, lang, url, start, page_size):
    main = researchnet_main(body, lang)
    heading, badge, unknown_date, _ = ARCHIVE_LABELS[lang]
    count = re.search(heading, main.text())
    if not count:
        raise ValueError(f"Missing ResearchNet archive result count: {url}")
    first, last, total = map(int, count.groups())
    expected_last = min(start + page_size - 1, total) if page_size else total
    table = main.find(lambda node: node.tag == "table" and cls(node, "rn-table-results"))
    if table is None or first != start or last != expected_last or first > last:
        raise ValueError(f"Unexpected ResearchNet archive result range: {url}")
    records = {}
    for row in table.findall(lambda node: node.tag == "tr"):
        cells = [cell for cell in row.children if cell.tag == "td"]
        if not cells:
            continue
        anchor = cells[0].find(lambda node: node.tag == "a" and node.attrs.get("href"))
        citation = urljoin(url, anchor.attrs["href"]) if anchor else ""
        parsed = urlsplit(citation)
        query = parse_qs(parsed.query)
        ids = query.get("prog", [])
        if (len(cells) != 2 or not anchor or not anchor.text() or not safe_url(citation)
                or parsed.hostname != "www.researchnet-recherchenet.ca" or parsed.path != "/rnr16/vwOpprtntyDtls.do"
                or query.get("view") != ["browseArchive"] or query.get("org") != ["CIHR"]
                or len(ids) != 1 or not ids[0].isdigit() or ids[0] in records):
            raise ValueError(f"Invalid or duplicate ResearchNet archive row: {url}")
        deadline = cells[1].text()
        records[ids[0]] = {
            "title": anchor.text(), "url": citation + ("&language=E" if lang == "en" else "&language=F"),
            "archiveBadge": cells[0].find(lambda node: node.tag == "span" and node.text() == badge) is not None,
            "deadlineText": deadline, "deadlineKnown": bool(deadline and deadline != unknown_date),
        }
    if len(records) != last - first + 1:
        raise ValueError(f"ResearchNet advertised {last - first + 1} rows, parsed {len(records)}: {url}")
    return records, total


def archive_language(acquire, lang):
    locale = "E" if lang == "en" else "F"
    query = f"{ARCHIVE_QUERY}&language={locale}"
    index = f"{ARCHIVE_SEARCH}?{query}"
    all_url = f"{ARCHIVE_SEARCH}?all=1&{query}"
    first, total = parse_archive_results(acquire(index), lang, index, 1, 25)
    records, full_total = parse_archive_results(acquire(all_url), lang, all_url, 1, None)
    if full_total != total or not first.keys() <= records.keys():
        raise ValueError(f"ResearchNet full results do not reconcile with page one ({lang})")
    last_page = (total + 24) // 25
    for page in dict.fromkeys((2, last_page)) if last_page >= 2 else ():
        url = f"{ARCHIVE_SEARCH}?next={page}&{query}"
        page_records, page_total = parse_archive_results(acquire(url), lang, url, (page - 1) * 25 + 1, 25)
        if page_total != total or not page_records.keys() <= records.keys():
            raise ValueError(f"ResearchNet archive page {page} disagrees with full results ({lang})")
    current = parse_rn(acquire(RN[lang]), lang, RN[lang])
    return records, current, {"advertised": total, "pagesAdvertised": last_page, "fullResultUrl": all_url}


def sample_archive_detail(acquire, lang, edition, current):
    main = researchnet_main(acquire(edition["url"]), lang)
    _, badge, _, launch_label = ARCHIVE_LABELS[lang]
    archived = main.find(lambda node: node.tag == "span" and node.text() == badge) is not None
    if archived != edition["archiveBadge"] or archived == current:
        raise ValueError(f"ResearchNet original contradicts the index status: {edition['url']}")
    launch = main.find(lambda node: node.tag == "strong" and node.text() == launch_label)
    if not launch:
        raise ValueError(f"ResearchNet original is missing its launch date: {edition['url']}")
    cells = launch.parent.parent.children
    return date.fromisoformat(cells[-1].text()).isoformat()


def collect_archive(_session, acquire):
    en, current_en, en_coverage = archive_language(acquire, "en")
    fr, current_fr, fr_coverage = archive_language(acquire, "fr")
    if en.keys() != fr.keys() or current_en.keys() != current_fr.keys():
        raise ValueError("English and French ResearchNet program identities differ")
    archived, current_overlap, unclassified = [], [], []
    for ident in sorted(en, key=int):
        if en[ident]["archiveBadge"] != fr[ident]["archiveBadge"]:
            raise ValueError(f"ResearchNet archive status differs by language: {ident}")
        if en[ident]["archiveBadge"]:
            if ident in current_en:
                raise ValueError(f"ResearchNet lists an archived program as current: {ident}")
            archived.append(ident)
        elif ident in current_en:
            current_overlap.append(ident)
        else:
            unclassified.append(ident)
    samples = {}
    for ident in dict.fromkeys(archived[:1] + archived[-1:] + current_overlap[-1:]):
        dates = {lang: sample_archive_detail(acquire, lang, edition, ident in current_en)
                 for lang, edition in (("en", en[ident]), ("fr", fr[ident]))}
        if dates["en"] != dates["fr"]:
            raise ValueError(f"ResearchNet launch dates differ by language: {ident}")
        samples[ident] = dates["en"]
    states = {"archived": archived, "launched": current_overlap, "archive-listed": unclassified}
    records = [{"id": f"cihr-program-{ident}", "programId": ident, "availability": state,
                "languages": {"en": en[ident], "fr": fr[ident]},
                **({"launchDate": samples[ident]} if ident in samples else {})}
               for state, ids in states.items() for ident in ids]
    return {"schemaVersion": 1, "collection": ARCHIVED_COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "records": records, "coverage": {"complete": True, "english": en_coverage, "french": fr_coverage,
                "archiveBadges": len(archived), "alsoCurrent": current_overlap, "unclassified": unclassified,
                "sampledLaunchDates": samples, "deadlineKnown": {
                    "en": sum(row["deadlineKnown"] for row in en.values()),
                    "fr": sum(row["deadlineKnown"] for row in fr.values())}}}


def collect(_session, acquire):
    notices = {lang: parse_cihr(acquire(url), lang, url) for lang, url in CIHR.items()}
    programs = {lang: parse_rn(acquire(url), lang, url) for lang, url in RN.items()}
    if (set(notices["en"]) != set(notices["fr"]) or set(programs["en"]) != set(programs["fr"])):
        raise ValueError("Bilingual CIHR or ResearchNet index identities differ")
    # Sample the latest preview and published notices in independently bounded publisher order.
    sample = list(notices["en"])[:12]
    records = []
    paired = 0
    for ident, en in notices["en"].items():
        editions = {lang: notices[lang][ident] for lang in ("en", "fr")}
        if editions["fr"]["noticeState"] != en["noticeState"]:
            raise ValueError(f"CIHR notice status differs between languages: {ident}")
        if ident in sample:
            for edition in editions.values():
                edition.update(notice_detail(acquire(edition["url"]), edition["url"]))
        links = {edition.get("linkedProgramId") for edition in editions.values()}
        linked = next(iter(links)) if len(links) == 1 and None not in links else None
        program_id = linked if linked in programs["en"] else None
        paired += bool(program_id)
        records.append({"id": f"cihr-notice-{ident}", "noticeId": ident, "programId": program_id,
                        "availability": en["noticeState"], "languages": editions})
    records.extend({"id": f"cihr-program-{ident}", "programId": ident, "availability": "launched",
                    "languages": {lang: programs[lang][ident] for lang in ("en", "fr")}}
                   for ident in sorted(programs["en"]))
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat(),
            "indexes": {"cihr": CIHR, "researchNet": RN}, "records": records,
            "coverage": {"previewNotices": sum(n["noticeState"] == "preview" for n in notices["en"].values()),
                         "pairedNotices": paired, "currentOpportunities": len(programs["en"]),
                         "sampledNoticeDetails": 2 * len(sample), "complete": True}}

def verify_archive(output):
    raw=output.read_bytes(); packet=json.loads(raw); root=output.parent/"sources"; digest=sha256(raw).hexdigest()
    if (root/"inventories"/COLLECTION/f"{digest}.json").read_bytes()!=raw: raise ValueError("Manifest differs from archived inventory")
    receipts={x["url"]:x for x in packet["sources"]}
    def replay(url):
        receipt=receipts.pop(url,None)
        if receipt is None: raise ValueError(f"Missing source receipt: {url}")
        key,size=receipt["sha256"],receipt["bytes"]; path=root/"objects"/key[:2]/key
        if not re.fullmatch("[a-f0-9]{64}",key) or not 0<size<=policy(url) or path.is_symlink() or not path.is_file() or path.stat().st_size!=size: raise ValueError(f"Invalid source object: {url}")
        body=path.read_bytes()
        if sha256(body).hexdigest()!=key: raise ValueError(f"Source hash mismatch: {url}")
        return body
    expected=collect(None,replay); expected["observedAt"]=packet["observedAt"]
    if len(set(x["url"] for x in packet["sources"])) != len(packet["sources"]) or receipts or expected!={k:v for k,v in packet.items() if k!="sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection":COLLECTION,"manifestSha256":digest,"coverage":packet["coverage"],"sourcesVerified":len(packet["sources"])}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--verify-archive", type=Path)
    parser.add_argument("--historical", action="store_true", help="Archive or replay the historical ResearchNet catalogue")
    args = parser.parse_args()
    try:
        if args.output and args.output.exists():
            collection = ARCHIVED_COLLECTION if args.historical else COLLECTION
            if json.loads(args.output.read_bytes())["collection"] != collection:
                raise ValueError(f"Output already holds another collection: {args.output}")
        if args.historical:
            result = (replay_inventory(args.verify_archive, ARCHIVED_COLLECTION, collect_archive, policy) if args.verify_archive
                      else archive_inventory(args.output, None, collect_archive, fetch, retain_complete=True)["coverage"])
        else:
            result = (verify_archive(args.verify_archive) if args.verify_archive
                      else archive_inventory(args.output, None, collect, fetch)["coverage"])
        print(json.dumps(result, ensure_ascii=False))
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        parser.error(str(error))
if __name__=="__main__": main()
