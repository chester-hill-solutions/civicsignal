#!/usr/bin/env python3
"""Archive a bounded bilingual PMO news-listing sample about First Ministers."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "first-ministers-publications"
ORIGIN = "https://www.pm.gc.ca"
LANGUAGES = ("en", "fr")
TAXONOMY = {lang: f"{ORIGIN}/{lang}/get-taxonomy-list" for lang in LANGUAGES}
VIEWS = {lang: f"{ORIGIN}/{lang}/views/ajax" for lang in LANGUAGES}
CATEGORIES = ("readouts", "statements", "releases")
PAGES = 6
MAX_BYTES = 4 * 1024 * 1024
MATCH = re.compile(r"(?i)(first\s+ministers?|premiers\s+ministres|premier\s+ministers?)")

def policy(url):
    if url in TAXONOMY.values(): return "application/json", 256 * 1024
    p = urlsplit(url)
    if p.scheme == "https" and p.netloc == "www.pm.gc.ca" and p.path in {urlsplit(x).path for x in VIEWS.values()}:
        q = parse_qs(p.query, keep_blank_values=True)
        if (set(q) == {"view_name", "view_display_id", "view_args", "page", "stNewsImg"}
                and q["view_name"] == ["news"] and q["view_display_id"] == ["page_1"]
                and re.fullmatch(r"\d{1,3}", q["view_args"][0]) and 0 <= int(q["page"][0]) < PAGES
                and q["stNewsImg"] == [""]): return "application/json", MAX_BYTES
    if p.scheme == "https" and p.netloc == "www.pm.gc.ca" and re.fullmatch(r"/(?:en/news|fr/nouvelles)/(?:readouts|statements|releases|news-releases|comptes-rendus|declarations|communiques)/\d{4}/\d{2}/\d{2}/[A-Za-z0-9-]+", p.path) and not p.query and not p.fragment:
        return "text/html", MAX_BYTES
    raise ValueError(f"Unexpected PMO source URL: {url}")

def fetch(url):
    media, limit = policy(url)
    r = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https", "--connect-timeout", "5", "--max-time", "20", "--max-filesize", str(limit), "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url], capture_output=True, timeout=23)
    lines = r.stderr.decode("utf8", "replace").strip().splitlines(); status, _, typ = (lines[-1] if lines else "").partition(" ")
    if r.returncode or status != "200" or typ.partition(";")[0].strip().lower() != media or not 0 < len(r.stdout) <= limit:
        raise OSError(f"PMO source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout

def norm(s): return " ".join(unescape(s or "").replace("\xa0", " ").split())

def taxonomy(body, lang):
    if not 0 < len(body) <= 256 * 1024: raise ValueError("Empty or oversized PMO taxonomy")
    data = json.loads(body)
    if not isinstance(data, dict) or any(not re.fullmatch(r"\d{1,3}", str(data.get(k, ""))) for k in CATEGORIES):
        raise ValueError(f"PMO news taxonomy lacks configured categories ({lang})")
    return {k: str(data[k]) for k in CATEGORIES}

def query_url(lang, category_id, page_no):
    return VIEWS[lang] + "?" + urlencode({"view_name":"news", "view_display_id":"page_1", "view_args":category_id, "page":str(page_no), "stNewsImg":""})

def listing_rows(body, lang):
    if not 0 < len(body) <= MAX_BYTES: raise ValueError("Empty or oversized PMO listing response")
    commands = json.loads(body)
    if not isinstance(commands, list): raise ValueError("PMO Views response is not a command list")
    fragment = next((c.get("data") for c in commands if isinstance(c, dict) and c.get("command") == "insert" and isinstance(c.get("data"), str)), None)
    if fragment is None: raise ValueError("PMO Views response has no rendered listing fragment")
    root = tree(fragment); rows=[]
    for li in root.findall(lambda n:n.tag == "li" and "news-row" in n.attrs.get("class", "").split()):
        anchors = li.findall(lambda n:n.tag == "a" and n.attrs.get("href"))
        a = next((x for x in anchors if x.parent and "title" in x.parent.attrs.get("class", "").split()), None)
        if not a: a = next((x for x in anchors if MATCH.search(norm(x.text()))), None)
        if not a: continue
        title=norm(a.text()); href=urljoin(ORIGIN + "/", a.attrs["href"]); p=urlsplit(href)
        expected_prefix="/en/news/" if lang=="en" else "/fr/nouvelles/"
        if p.scheme!="https" or p.netloc!="www.pm.gc.ca" or not p.path.startswith(expected_prefix) or p.query or p.fragment: raise ValueError("PMO listing contains an untrusted article URL")
        nid=re.search(r"\bnid-(\d+)\b",li.attrs.get("class", "")); time=li.find(lambda n:n.tag=="time" and n.attrs.get("datetime"))
        category=li.find(lambda n:n.tag=="div" and "category" in n.attrs.get("class", "").split())
        if not nid or not time or not title: raise ValueError("PMO news row lacks node identity, date, or title")
        rows.append({"publisherId":nid.group(1),"language":lang,"title":title,"publishedAt":time.attrs["datetime"],"displayedDate":norm(time.text()),"publicationType":norm(category.text()) if category else None,"sourceUrl":href})
    return rows

def article_record(body, row):
    if not 0 < len(body) <= MAX_BYTES: raise ValueError("Empty or oversized PMO article")
    root=tree(body.decode("utf-8-sig")); h=root.find(lambda n:n.tag in ("h1","h2","h3","h4") and MATCH.search(norm(n.text())))
    html=root.find(lambda n:n.tag=="html")
    if html and html.attrs.get("lang") and html.attrs["lang"].split("-",1)[0]!=row["language"]: raise ValueError("PMO article language conflicts with listing edition")
    if not h: raise ValueError("PMO article has no title")
    title=norm(h.text()); published=root.find(lambda n:n.tag=="time" and n.attrs.get("datetime"))
    issued=root.find(lambda n:n.tag=="meta" and n.attrs.get("name")=="dcterms.issued" and n.attrs.get("content"))
    issued_date=issued.attrs["content"] if issued else (published.attrs["datetime"] if published else None)
    if not MATCH.search(title): raise ValueError("Linked PMO article title does not identify a First Ministers item")
    if not issued_date or issued_date[:10] != row["publishedAt"][:10]: raise ValueError("PMO article date conflicts with listing row")
    return {"recordType":"pmo-first-ministers-publication-original","publisherId":row["publisherId"],"language":row["language"],"title":title,"publishedAt":row["publishedAt"],"articlePublishedAt":issued_date,"publicationType":row["publicationType"],"sourceUrl":row["sourceUrl"],"original":{"status":"archived","sha256":sha256(body).hexdigest(),"bytes":len(body)}}

def collect(_session, acquire):
    records=[]; indexes={}; candidate_rows=[]; article_coverage={}
    for lang in LANGUAGES:
        tx_url=TAXONOMY[lang]; tx=taxonomy(acquire(tx_url),lang); indexes[lang]={"taxonomyUrl":tx_url,"categories":{}}
        for cat in CATEGORIES:
            matched=[]; page_counts=[]; exhausted=False
            for page_no in range(PAGES):
                url=query_url(lang,tx[cat],page_no); rows=listing_rows(acquire(url),lang); page_counts.append(len(rows))
                if page_no == 0 and not rows: raise ValueError(f"PMO {lang} {cat} first listing page is empty or malformed")
                for row in rows:
                    row["publicationTypeKey"]=cat; row["indexUrl"]=url
                    if MATCH.search(row["title"]): matched.append(row)
                if not rows: exhausted=True; break
            indexes[lang]["categories"][cat]={"taxonomyId":tx[cat],"pagesCaptured":len(page_counts),"rowsPerPage":page_counts,"pageCapReached":not exhausted and len(page_counts)==PAGES,"matchedRows":len(matched)}
            candidate_rows.extend(matched); records.extend({"recordType":"pmo-news-listing-entry",**row} for row in matched)
    seen=set(); gaps=[]
    for row in candidate_rows:
        if row["sourceUrl"] in seen: continue
        seen.add(row["sourceUrl"])
        try:
            original=article_record(acquire(row["sourceUrl"]),row); records.append(original)
            article_coverage[row["language"]]=article_coverage.get(row["language"],0)+1
        except (OSError,ValueError) as e: gaps.append({"url":row["sourceUrl"],"detail":str(e)[:400]})
    for lang in LANGUAGES:
        records.append({"recordType":"pmo-first-ministers-window-observation","language":lang,"sourceUrl":TAXONOMY[lang],"categoryCoverage":indexes[lang]["categories"],"matchingListingEntries":sum(indexes[lang]["categories"][c]["matchedRows"] for c in CATEGORIES),"archivedMatchingArticles":article_coverage.get(lang,0),"evidenceNote":"A typed observation of the bounded bilingual PMO listing sweep; zero title matches are valid after all configured first pages and listing windows parse."})
    complete=(not gaps and all(indexes[lang]["categories"][c]["pagesCaptured"]>0 and indexes[lang]["categories"][c]["rowsPerPage"][0]>0 for lang in LANGUAGES for c in CATEGORIES))
    return {"schemaVersion":1,"collection":COLLECTION,"observedAt":datetime.now(timezone.utc).isoformat().replace("+00:00","Z"),"scope":{"languages":list(LANGUAGES),"categories":list(CATEGORIES),"listingPageCap":PAGES,"filter":"title contains First Ministers / premiers ministres terms","completeAppliesTo":"captured first six publisher listing pages for each configured category and language, plus all title-matched linked PMO article originals"},"indexes":indexes,"coverage":{"matchingListingEntries":len(candidate_rows),"archivedMatchingArticles":sum(article_coverage.values()),"archivedArticlesByLanguage":article_coverage,"articleGaps":gaps,"complete":complete},"records":records}

def verify_archive(output):
    raw=output.read_bytes(); packet=json.loads(raw); root=output.parent/"sources"; digest=sha256(raw).hexdigest()
    if (root/"inventories"/COLLECTION/f"{digest}.json").read_bytes()!=raw: raise ValueError("Manifest differs from archived inventory")
    receipts={x["url"]:x for x in packet["sources"]}
    def replay(url):
        _,limit=policy(url); rec=receipts.pop(url,None)
        if rec is None: raise ValueError(f"Missing source receipt: {url}")
        key,size=rec["sha256"],rec["bytes"]; path=root/"objects"/key[:2]/key
        if not re.fullmatch("[a-f0-9]{64}",key) or not 0<size<=limit or path.is_symlink() or not path.is_file() or path.stat().st_size!=size: raise ValueError(f"Invalid source object: {url}")
        body=path.read_bytes()
        if sha256(body).hexdigest()!=key: raise ValueError(f"Source hash mismatch: {url}")
        return body
    expected=collect(None,replay); expected["observedAt"]=packet["observedAt"]
    if receipts or expected!={k:v for k,v in packet.items() if k!="sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection":COLLECTION,"manifestSha256":digest,"coverage":packet["coverage"],"sourcesVerified":len(packet["sources"])}

def main():
    p=argparse.ArgumentParser(description=__doc__);g=p.add_mutually_exclusive_group(required=True);g.add_argument("--output",type=Path);g.add_argument("--verify-archive",type=Path);a=p.parse_args()
    try: print(json.dumps(verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output,None,collect,fetch)))
    except (OSError,ValueError,KeyError,TypeError,subprocess.TimeoutExpired) as e: p.error(str(e))
if __name__=="__main__": main()
