#!/usr/bin/env python3
"""Archive Accessibility Standards Canada's work program and public review indexes."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION="accessibility-standards-reviews"
BASE="https://accessible.canada.ca"
INDEXES={"en":BASE+"/standards-and-technical-guides/standards-under-public-review",
         "fr":"https://accessibilite.canada.ca/elaboration-normes-accessibilite/normes-en-cours-dexamen-public"}
WORK=BASE+"/standards-and-technical-guides/accessibility-standards-canada-standards-work-program"
HOSTS={"accessible.canada.ca","accessibilite.canada.ca"}
MAX=4*1024*1024
# Declared canonical redirects only. The French review index answers HTTP 301 to
# this official page; any other target is refused, and an off-host target is
# always refused (never followed outside the official hosts).
CANONICAL_REDIRECTS={
    "https://accessibilite.canada.ca/elaboration-normes-accessibilite/normes-en-cours-dexamen-public":
        "https://accessibilite.canada.ca/normes-et-guides-techniques/normes-en-cours-dexamen-public",
}

def policy(url):
    p=urlsplit(url)
    if p.scheme=="https" and p.hostname in HOSTS and not p.query and not p.fragment and p.path: return MAX
    raise ValueError(f"Unexpected Accessibility Standards Canada URL: {url}")

def fetch(url, hops=0):
    limit=policy(url)
    r=subprocess.run(["curl","--disable","--silent","--show-error","--globoff","--proto","=https","--connect-timeout","5","--max-time","20","--max-filesize",str(limit),"--fail","--write-out","%{stderr}\n%{http_code}\t%{content_type}\t%{redirect_url}",url],capture_output=True,timeout=23)
    # Tab-delimited: a Content-Type such as "text/html; charset=utf-8" contains a space.
    lines=r.stderr.decode("utf8","replace").strip().splitlines(); status,_,rest=(lines[-1] if lines else "").partition("\t")
    typ,_,location=rest.partition("\t")
    if status in ("301","302","303","307","308") and location:
        target=urljoin(url,location); p=urlsplit(target); declared=CANONICAL_REDIRECTS.get(url)
        if p.scheme!="https" or p.hostname not in HOSTS:
            raise OSError(f"Accessibility Standards Canada redirected off its official hosts: {url} -> {target}")
        if declared is None or target!=declared:
            raise OSError(f"Accessibility Standards Canada redirected to an undeclared target: {url} -> {target}")
        if hops>=2:
            raise OSError(f"Accessibility Standards Canada exceeded its redirect bound: {url}")
        return fetch(target,hops+1)
    if r.returncode or status!="200" or typ.partition(";")[0].strip().lower()!="text/html" or not 0<len(r.stdout)<=limit: raise OSError(f"Accessibility Standards Canada source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout

def norm(s): return " ".join((s or "").split())
def parse_review(body,lang,url):
    if not body or len(body)>MAX or re.search(rb"<!\s*ENTITY\b",body,re.I): raise ValueError("Empty, unsafe or oversized public review index")
    root=tree(body.decode("utf-8-sig")); main=root.find(lambda n:n.tag=="main")
    if main is None: raise ValueError(f"{lang} review index has no main content")
    full=norm(main.text()).lower()
    # A zero count is accepted only when the publisher explicitly says there are
    # no drafts under review; a missing list or empty page is a coverage gap.
    no_reviews=("there are currently no standards under public review" in full or "il n’y a actuellement aucune norme en cours d'examen public" in full or "il n'y a actuellement aucune norme en cours d'examen public" in full)
    rows=[]
    for a in main.findall(lambda n:n.tag=="a" and n.attrs.get("href")):
        title=norm(a.text()); href=urljoin(url,a.attrs["href"]); p=urlsplit(href)
        if not title or p.hostname not in HOSTS or p.scheme!="https" or href==url: continue
        rows.append({"title":title,"url":href,"language":lang})
    if no_reviews: rows=[]
    # Dedupe by source URL, preserving publisher order.
    rows=list({r["url"]:r for r in reversed(rows)}.values())[::-1]
    if not rows and not no_reviews: raise ValueError(f"{lang} review index has no records and no explicit zero-review statement")
    return {"records":rows,"explicitZero":no_reviews}

def parse_work(body):
    if not body or len(body)>MAX or re.search(rb"<!\s*ENTITY\b",body,re.I): raise ValueError("Empty, unsafe or oversized work program")
    root=tree(body.decode("utf-8-sig")); main=root.find(lambda n:n.tag=="main")
    if main is None: raise ValueError("Work program has no main content")
    records=[]; seen=set()
    for tr in main.findall(lambda n:n.tag=="tr"):
        cells=[norm(c.text()) for c in tr.findall(lambda n:n.tag in ("th","td"))]
        if len(cells)<7 or cells[0].lower()=="title": continue
        title=cells[0]
        if not title or title.lower() in seen: continue
        seen.add(title.lower())
        records.append({"title":title,"projectType":cells[1],"currentStageCode":cells[2],"stageCommenced":cells[3],"publicCommentStart":cells[4],"publicCommentEnd":cells[5],"publicationTarget":cells[6],"sourceUrl":WORK})
    links=[]
    for a in main.findall(lambda x:x.tag=="a" and x.attrs.get("href")):
        title=norm(a.text()); href=urljoin(WORK,a.attrs["href"]); p=urlsplit(href)
        if not title or p.scheme!="https" or p.hostname not in HOSTS or href==WORK: continue
        # Treat explicit standards/document links as published controls, not all
        # navigation links from the publisher's shared site chrome.
        if "database" in p.path or "base-de-donnees" in p.path:
            links.append({"title":title,"url":href})
    if not records: raise ValueError("Work program contains no identifiable standards or work items")
    return records,links

def collect(_session,acquire):
    review={}; hashes={}
    work_body=acquire(WORK); hashes["work-program"]=sha256(work_body).hexdigest()
    work,links=parse_work(work_body)
    for lang,url in INDEXES.items():
        body=acquire(url); hashes["review-"+lang]=sha256(body).hexdigest(); review[lang]=parse_review(body,lang,url)
    # Preserve one clearly published work-program stage as the control. The
    # source lists the stage code explicitly; do not synthesize a detail URL.
    sampled=[]; detail_gap=None
    published=next((r for r in work if r["currentStageCode"].startswith("60.")),None)
    if published:
        sampled.append({"title":published["title"],"currentStageCode":published["currentStageCode"],"status":"published-stage-control","sourceUrl":WORK})
    if not work: raise ValueError("Work program record set is empty")
    return {"schemaVersion":1,"collection":COLLECTION,"observedAt":datetime.now(timezone.utc).isoformat().replace("+00:00","Z"),"sourceIndexes":{"workProgram":WORK,"publicReviewIndexes":INDEXES},"records":[*work, *(r for edition in review.values() for r in edition["records"])],"reviewIndexes":{lang:{"url":INDEXES[lang],"recordCount":len(review[lang]["records"]),"explicitZero":review[lang]["explicitZero"]} for lang in ("en","fr")},"publishedStandards":sampled,"coverage":{"workProgramRecords":len(work),"publicReviews":{k:len(v["records"]) for k,v in review.items()},"explicitZeroReviews":{k:v["explicitZero"] for k,v in review.items()},"publishedControlSampled":bool(sampled),"gaps":[detail_gap] if detail_gap else [],"complete":True}}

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
    if receipts or expected!={k:v for k,v in packet.items() if k!="sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection":COLLECTION,"manifestSha256":digest,"coverage":packet["coverage"],"sourcesVerified":len(packet["sources"])}

def main():
    p=argparse.ArgumentParser(description=__doc__); g=p.add_mutually_exclusive_group(required=True); g.add_argument("--output",type=Path); g.add_argument("--verify-archive",type=Path); a=p.parse_args()
    try: print(json.dumps(verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output,None,collect,fetch)))
    except (OSError,ValueError,KeyError,TypeError,subprocess.TimeoutExpired) as e: p.error(str(e))
if __name__=="__main__": main()
