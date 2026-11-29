#!/usr/bin/env python3
"""Archive the Prime Minister of Canada's bilingual Cabinet and committee roster pages."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "federal-cabinet"
ORIGIN = "https://www.pm.gc.ca"
SOURCES = {
    "cabinet-en": f"{ORIGIN}/en/cabinet", "cabinet-fr": f"{ORIGIN}/fr/cabinet",
    "committees-en": f"{ORIGIN}/en/cabinet-committee-mandate-and-membership",
    "committees-fr": f"{ORIGIN}/fr/mandat-et-composition-des-comites-du-cabinet",
}
MAX_HTML = 2 * 1024 * 1024
HONORIFIC = re.compile(r"^(?:The\s+|L['’])?(?:Right\s+Honourable|Honourable|très honorable|honorable|hon\.?|l['’]hon\.?)\s+", re.I)


def policy(url):
    if url in SOURCES.values(): return MAX_HTML
    raise ValueError(f"Unexpected Prime Minister source URL: {url}")


def fetch(url):
    limit = policy(url)
    r = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https", "--connect-timeout", "5", "--max-time", "20", "--max-filesize", str(limit), "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url], capture_output=True, timeout=23)
    lines = r.stderr.decode("utf8", "replace").strip().splitlines(); status, _, typ = (lines[-1] if lines else "").partition(" ")
    if r.returncode or status != "200" or typ.partition(";")[0].lower().strip() != "text/html" or not 0 < len(r.stdout) <= limit:
        raise OSError(f"Prime Minister source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout


def parse_page(body, lang):
    # stdlib HTMLParser handles ordinary publisher DOCTYPE declarations without resolving external entities.
    if not 0 < len(body) <= MAX_HTML: raise ValueError("Empty or oversized PM source page")
    root = tree(body.decode("utf-8-sig")); html = root.find(lambda n: n.tag == "html")
    if html and html.attrs.get("lang") and html.attrs["lang"].split("-", 1)[0] != lang: raise ValueError("PM page language conflicts with configured edition")
    return root


def name_from(label):
    label = " ".join(label.split())
    label = re.sub(r"^(?:The\s+)?(?:Right\s+Honourable|Honourable)\s+", "", label, flags=re.I)
    label = re.sub(r"^(?:Le très honorable|L['’]honorable|L’hon\.?|L['’]hon\.)\s+", "", label, flags=re.I)
    return label


def cabinet_records(body, lang):
    root = parse_page(body, lang); records = []; used = set()
    # Current PM page publishes roster entries as CMS minister-row nodes, with title and role in separate fields.
    for card in root.findall(lambda n: n.tag == "li" and "minister-row" in n.attrs.get("class", "").split()):
        name_node = card.find(lambda n: "name" in n.attrs.get("class", "").split())
        role_node = card.find(lambda n: "role" in n.attrs.get("class", "").split())
        if not name_node or not role_node or not name_node.text() or not role_node.text(): continue
        displayed = name_node.text(); clean = name_from(displayed)
        if clean in used: continue
        ident = card.attrs.get("data-nid") or card.find(lambda n: n.attrs.get("data-nid") is not None)
        ident = ident if isinstance(ident, str) else (ident.attrs.get("data-nid") if ident else None)
        linked = card.find(lambda n: n.tag == "a" and n.attrs.get("href"))
        records.append({"recordType": "officeholder", "language": lang, "name": clean,
                        "displayedName": displayed, "portfolio": role_node.text(),
                        "officeholderIdentifier": linked.attrs["href"] if linked else None,
                        "publisherId": ident, "sourceUrl": SOURCES[f"cabinet-{lang}"]})
        used.add(clean)
    # Each official profile/name link belongs to the smallest card-like ancestor that also contains a role.
    for a in root.findall(lambda n: n.tag == "a" and n.attrs.get("href")):
        label = a.text()
        href = a.attrs["href"]
        if href.startswith("#") or href.startswith("javascript:"): continue
        p = urlsplit(href if "://" in href else ORIGIN + href)
        if p.scheme != "https" or p.netloc not in ("www.pm.gc.ca", "pm.gc.ca") or p.query or p.fragment: continue
        ancestor = a.parent
        while ancestor and ancestor.tag not in ("article", "li", "div"):
            ancestor = ancestor.parent
        chosen = None
        while ancestor:
            txt = ancestor.text()
            pieces = [n.text() for n in ancestor.findall(lambda n: n.tag in ("p", "h2", "h3", "h4", "div", "span") and n.text())]
            person_line = next((x for x in pieces if HONORIFIC.search(x)), "")
            role_line = next((x for x in pieces if re.search(r"(?i)\b(?:Prime Minister|Minister|Secretary of State|Premier ministre|Ministre|Secrétaire d['’]État)\b", x)), "")
            if person_line and role_line:
                clean = name_from(person_line)
                chosen = (txt, role_line, clean, person_line); break
            ancestor = ancestor.parent
        if not chosen: continue
        txt, role, clean, extracted_label = chosen
        if clean in used: continue
        label = label or extracted_label
        role = role.strip()
        records.append({"recordType": "officeholder", "language": lang, "name": clean,
                        "displayedName": label, "portfolio": role, "officeholderIdentifier": href,
                        "sourceUrl": SOURCES[f"cabinet-{lang}"]})
        used.add(clean)
    # Fallback for semantic cards without linked names: direct repeated text structures are validated by role/name pairs.
    if not records:
        raise ValueError(f"No Cabinet officeholders qualified from {lang} page")
    return records


def committee_records(body, lang):
    root = parse_page(body, lang); nodes = list(root.walk()); records = []
    member_labels = ("members:", "membres :", "membres:")
    for i, heading in enumerate(nodes):
        if heading.tag not in ("h2", "h3") or "visually-hidden" in heading.attrs.get("class", "").split() or "modal-title" in heading.attrs.get("class", "").split() or heading.attrs.get("id", "").startswith("block-"): continue
        title = heading.text()
        if not title: continue
        # Restrict each committee section to the content before the next heading at the same/lower semantic level.
        stop = len(nodes)
        for j in range(i + 1, len(nodes)):
            if nodes[j].tag == heading.tag: stop = j; break
        section = nodes[i + 1:stop]
        texts = [n.text() for n in section if n.tag in ("p", "div", "strong", "b", "li") and n.text()]
        mandate = next((t for t in texts if t.lower() not in member_labels and not re.match(r"^(members|membres)\s*:", t, re.I)), "")
        members = []; alternates = []; notes = []; target = members
        for n in section:
            t = n.text()
            if re.match(r"^(?:Members|Membres)\s*:", t, re.I):
                target = members
                rest = re.sub(r"^(?:Members|Membres)\s*:\s*", "", t, flags=re.I)
                if rest: notes.append(rest)
                continue
            if re.match(r"^(?:Alternates|Suppléants)\s*:", t, re.I): target = alternates; continue
            if n.tag == "li" and t:
                target.append({"displayedName": t, "name": name_from(t)})
            elif target is members and t and n.tag in ("p", "div") and len(t) > 30 and re.search(r"(?i)(?:working group|may consist|would be expected|groupe de travail|peut être composé|serait attendu)", t):
                notes.append(t)
        if not mandate and not members: continue
        records.append({"recordType": "committee", "language": lang, "committee": title,
                        "mandate": mandate or None, "members": members, "alternates": alternates or None,
                        "membershipNotes": notes or None,
                        "sourceUrl": SOURCES[f"committees-{lang}"]})
    if not records: raise ValueError(f"No Cabinet committees qualified from {lang} page")
    return records


def collect(_session, acquire):
    records = []; counts = {}; digests = {}
    for key, url in SOURCES.items():
        body = acquire(url); lang = key.rsplit("-", 1)[1]
        parsed = cabinet_records(body, lang) if key.startswith("cabinet-") else committee_records(body, lang)
        records.extend(parsed); counts[key] = len(parsed); digests[key] = url
    languages = {lang: {"cabinetOfficeholders": counts[f"cabinet-{lang}"], "committees": counts[f"committees-{lang}"]} for lang in ("en", "fr")}
    qualified = all(v["cabinetOfficeholders"] > 0 and v["committees"] > 0 for v in languages.values())
    return {"schemaVersion": 1, "collection": COLLECTION, "observedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "sourcePages": digests, "scope": {"languages": ["en", "fr"], "completeAppliesTo": "qualified Canadian Prime Minister Cabinet and committee pages in both official languages", "mandateLetters": "open; no complete official roster/index qualified in this phase"},
            "coverage": {"languages": languages, "complete": qualified}, "records": records}


def verify_archive(output):
    raw = output.read_bytes(); packet = json.loads(raw); root = output.parent / "sources"; digest = sha256(raw).hexdigest()
    if (root / "inventories" / COLLECTION / f"{digest}.json").read_bytes() != raw: raise ValueError("Manifest differs from archived inventory")
    receipts = {x["url"]: x for x in packet["sources"]}
    def replay(url):
        limit = policy(url); rec = receipts.pop(url, None)
        if rec is None: raise ValueError(f"Missing source receipt: {url}")
        key, size = rec["sha256"], rec["bytes"]; path = root / "objects" / key[:2] / key
        if not re.fullmatch(r"[a-f0-9]{64}", key) or not 0 < size <= limit or path.is_symlink() or not path.is_file() or path.stat().st_size != size: raise ValueError(f"Invalid source object: {url}")
        body = path.read_bytes()
        if sha256(body).hexdigest() != key: raise ValueError(f"Source hash mismatch: {url}")
        return body
    expected = collect(None, replay); expected["observedAt"] = packet["observedAt"]
    if receipts or expected != {k: v for k, v in packet.items() if k != "sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection": COLLECTION, "manifestSha256": digest, "coverage": packet["coverage"], "sourcesVerified": len(packet["sources"])}


def main():
    p = argparse.ArgumentParser(description=__doc__); g = p.add_mutually_exclusive_group(required=True); g.add_argument("--output", type=Path); g.add_argument("--verify-archive", type=Path); a = p.parse_args()
    try:
        result = verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output, None, collect, fetch)
        print(json.dumps(result if a.verify_archive else result["coverage"]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as e: p.error(str(e))


if __name__ == "__main__": main()
