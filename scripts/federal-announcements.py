#!/usr/bin/env python3
"""Archive bounded bilingual Canada.ca news feeds and linked announcement pages."""
import argparse
from html.entities import html5
from html import unescape
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import quote_plus, urlsplit
from xml.etree import ElementTree

from lib.parliament_intake import archive_inventory
from lib.html_tree import tree

COLLECTION = "federal-announcements"
API = "https://api.io.canada.ca/io-server/gc/news/{lang}/v2?"
ORGS = {"finance": ("departmentfinance", "Department of Finance Canada", "Ministère des Finances Canada"),
        "ised": ("departmentofindustry", "Innovation, Science and Economic Development Canada", "Innovation, Sciences et Développement économique Canada"),
        "health": ("departmentofhealth", "Health Canada", "Santé Canada")}
LANGS = ("en", "fr")
FEEDS = {f"{org}-{lang}": API.format(lang=lang) + f"atomtitle={quote_plus(title)}&dept={dept}&format=atom&orderBy=desc&pick=50&sort=publishedDate"
         for org, (dept, en, fr) in ORGS.items() for lang, title in zip(LANGS, (en, fr))}
MAX_FEED = 2 * 1024 * 1024
MAX_PAGE = 2 * 1024 * 1024
ATOM = "{http://www.w3.org/2005/Atom}"

def policy(url):
    if url in FEEDS.values(): return "application/atom+xml", MAX_FEED
    p = urlsplit(url)
    if p.scheme == "https" and p.hostname == "www.canada.ca" and not p.query and not p.fragment and p.path.endswith(".html"):
        return "text/html", MAX_PAGE
    raise ValueError(f"Unexpected Canada.ca source URL: {url}")

def fetch(url):
    media, limit = policy(url)
    r = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https", "--connect-timeout", "5", "--max-time", "15", "--max-filesize", str(limit), "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url], capture_output=True, timeout=18)
    lines = r.stderr.decode("utf8", "replace").strip().splitlines()
    status, _, typ = (lines[-1] if lines else "").partition(" ")
    allowed = {media, "application/xml", "text/xml"} if media == "application/atom+xml" else {media}
    if r.returncode or status != "200" or typ.partition(";")[0].strip().lower() not in allowed or not 0 < len(r.stdout) <= limit:
        raise OSError(f"Canada.ca source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout

def norm(s): return " ".join((s or "").split())
def feed_rows(raw, key):
    if not 0 < len(raw) <= MAX_FEED or re.search(rb"<!\s*(?:DOCTYPE|ENTITY)\b", raw, re.I): raise ValueError("Empty/unsafe/oversized Canada.ca feed")
    markup = raw.decode("utf-8-sig")
    # The API occasionally emits HTML named entities inside Atom text nodes.
    def entity(m):
        if m.group(1)+";" not in html5: return m.group(0)
        return "".join(f"&#{ord(char)};" for char in unescape(m.group(0)))
    markup = re.sub(r"&([A-Za-z][A-Za-z0-9]+);", entity, markup)
    root = ElementTree.fromstring(markup); language = key.rsplit("-", 1)[1]; org = key.rsplit("-", 1)[0]
    expected_title = ORGS[org][1 if language == "en" else 2]
    if root.tag != ATOM+"feed" or norm(root.findtext(ATOM+"title")) != expected_title: raise ValueError("Publisher feed identity does not match configured issuer")
    updated=norm(root.findtext(ATOM+"updated"))
    if not updated or datetime.fromisoformat(updated.replace("Z","+00:00")).utcoffset() is None: raise ValueError("Feed as-of time has no timezone")
    entries = root.findall(ATOM+"entry")
    if not entries or len(entries)>50: raise ValueError("Publisher feed is empty or exceeds its declared 50-entry window")
    rows=[]
    for e in entries:
        title=norm(e.findtext(ATOM+"title")); ident=norm(e.findtext(ATOM+"id")); date=norm(e.findtext(ATOM+"published") or e.findtext(ATOM+"updated"))
        links=[x.get("href","") for x in e.findall(ATOM+"link") if x.get("rel", "alternate")=="alternate"]
        dt=datetime.fromisoformat(date.replace("Z", "+00:00"))
        if not title or not ident or len(links)!=1 or dt.utcoffset() is None: raise ValueError("Incomplete feed entry evidence")
        p=urlsplit(links[0])
        if p.scheme!="https" or p.hostname!="www.canada.ca" or p.query or p.fragment: raise ValueError("Untrusted original link")
        typ=norm(e.findtext("{http://purl.org/dc/terms/}type"))
        category=e.find(ATOM+"category")
        typ=typ or (norm(category.get("term")) if category is not None else "")
        rows.append({"publisherId":ident,"organization":org,"issuer":expected_title,"language":language,"title":title,"publishedAt":date,"feedUpdatedAt":updated,"publishedType":typ or "unspecified","sourceUrl":links[0]})
    return rows

def verify_original(body, row):
    if not body.rstrip().lower().endswith(b"</html>"): raise ValueError("Original is not complete HTML")
    root=tree(body.decode("utf-8-sig")); html=root.find(lambda n:n.tag=="html"); head=root.find(lambda n:n.tag=="head")
    if html and html.attrs.get("lang") and html.attrs["lang"].split("-",1)[0]!=row["language"]: raise ValueError("Original language conflicts with feed edition")
    if head:
        canon=[n.attrs.get("href") for n in head.findall(lambda n:n.tag=="link" and n.attrs.get("rel")=="canonical")]
        if canon and canon != [row["sourceUrl"]]: raise ValueError("Original canonical URL conflicts with feed link")
    return {"status":"archived","sha256":sha256(body).hexdigest(),"bytes":len(body)}

def collect(_session, acquire):
    records=[]; gaps=[]; counts={}; feed_updated={}; fetched_pages={}
    for key,url in FEEDS.items():
        raw=acquire(url); rows=feed_rows(raw,key); counts[key]=len(rows); feed_updated[key]=rows[0]["feedUpdatedAt"]
        # A modest deterministic sample: newest listed original per organization/language.
        for row in rows[:1]:
            try:
                body=fetched_pages.get(row["sourceUrl"])
                if body is None:
                    body=acquire(row["sourceUrl"]); fetched_pages[row["sourceUrl"]]=body
                row["original"]=verify_original(body,row)
            except (OSError,ValueError) as e:
                row["original"]={"status":"unavailable" if isinstance(e,OSError) else "invalid"}
                gaps.append({"url":row["sourceUrl"],"reason":"original-"+row["original"]["status"],"detail":str(e)[:500]})
        records.extend(rows)
    coverage={"feedEntries":counts,"feedUpdatedAt":feed_updated,"sampledOriginals":sum(r.get("original",{}).get("status")=="archived" for r in records),"sampledOriginalGaps":len(gaps),"sampleScope":"newest entry per configured organization and language","gaps":gaps,"complete":True}
    return {"schemaVersion":1,"collection":COLLECTION,"observedAt":datetime.now(timezone.utc).isoformat().replace("+00:00","Z"),"feeds":{k:{"url":v,"updatedAt":feed_updated[k]} for k,v in FEEDS.items()},"scope":{"organizations":list(ORGS),"languages":list(LANGS),"feedLimit":50,"completeAppliesTo":"all configured feed snapshots; sampled originals are opportunistic"},"coverage":coverage,"records":records}

def verify_archive(output):
    raw=output.read_bytes(); packet=json.loads(raw); root=output.parent/"sources"; digest=sha256(raw).hexdigest()
    if (root/"inventories"/COLLECTION/f"{digest}.json").read_bytes()!=raw: raise ValueError("Manifest differs from archived inventory")
    receipts={x["url"]:x for x in packet["sources"]}; gaps={x.get("url"):x.get("detail","") for x in packet["coverage"]["gaps"]}
    def replay(url):
        _,limit=policy(url); receipt=receipts.pop(url,None)
        if receipt is None:
            if url in gaps: raise OSError(gaps[url])
            raise ValueError(f"Missing source receipt: {url}")
        key,size=receipt["sha256"],receipt["bytes"]; path=root/"objects"/key[:2]/key
        if not re.fullmatch("[a-f0-9]{64}",key) or not 0<size<=limit or path.is_symlink() or not path.is_file() or path.stat().st_size!=size: raise ValueError(f"Invalid source object: {url}")
        body=path.read_bytes()
        if sha256(body).hexdigest()!=key: raise ValueError(f"Source hash mismatch: {url}")
        return body
    expected=collect(None,replay); expected["observedAt"]=packet["observedAt"]
    if receipts or expected!={k:v for k,v in packet.items() if k!="sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection":COLLECTION,"manifestSha256":digest,"coverage":packet["coverage"],"sourcesVerified":len(packet["sources"])}

def main():
    p=argparse.ArgumentParser(description=__doc__); g=p.add_mutually_exclusive_group(required=True); g.add_argument("--output",type=Path); g.add_argument("--verify-archive",type=Path); a=p.parse_args()
    try:
        result=verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output,None,collect,fetch)
        print(json.dumps(result if a.verify_archive else result["coverage"]))
    except (OSError,ValueError,KeyError,TypeError,ElementTree.ParseError,subprocess.TimeoutExpired) as e: p.error(str(e))
if __name__=="__main__": main()
