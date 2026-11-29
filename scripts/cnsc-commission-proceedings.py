#!/usr/bin/env python3
"""Archive a bounded bilingual sweep of CNSC Commission documents."""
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

COLLECTION="cnsc-commission-proceedings"
INDEXES={"en":"https://www.cnsc-ccsn.gc.ca/eng/the-commission/commission-documents/",
         "fr":"https://www.cnsc-ccsn.gc.ca/fra/the-commission/commission-documents/"}
HOST="www.cnsc-ccsn.gc.ca"
DOC_HOST="api.cnsc-ccsn.gc.ca"
MAX_HTML=4*1024*1024
MAX_FILE=30*1024*1024
PER_LANGUAGE_LIMIT=24
MONTHS={
    "en":{"january":1,"february":2,"march":3,"april":4,"may":5,"june":6,"july":7,"august":8,"september":9,"october":10,"november":11,"december":12},
    "fr":{"janvier":1,"février":2,"fevrier":2,"mars":3,"avril":4,"mai":5,"juin":6,"juillet":7,"août":8,"aout":8,"septembre":9,"octobre":10,"novembre":11,"décembre":12,"decembre":12},
}

def policy(url):
    if url in INDEXES.values(): return "text/html",MAX_HTML
    p=urlsplit(url)
    if p.scheme=="https" and p.hostname==DOC_HOST and not p.query and not p.fragment and re.fullmatch(r"/dms/digital-medias/[^/]+\.pdf/object",p.path): return "application/pdf",MAX_FILE
    raise ValueError(f"Unexpected CNSC source URL: {url}")

def fetch(url):
    media,limit=policy(url)
    r=subprocess.run(["curl","--disable","--silent","--show-error","--globoff","--proto","=https","--connect-timeout","5","--max-time","25","--max-filesize",str(limit),"--fail","--write-out","%{stderr}\\n%{http_code} %{content_type}",url],capture_output=True,timeout=28)
    lines=r.stderr.decode("utf8","replace").strip().splitlines(); status,_,typ=(lines[-1] if lines else "").partition(" ")
    if r.returncode or status!="200" or typ.partition(";")[0].strip().lower()!=media or not 0<len(r.stdout)<=limit: raise OSError(f"CNSC source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    if media=="application/pdf" and not r.stdout.startswith(b"%PDF-"): raise ValueError(f"CNSC linked file is not PDF: {url}")
    return r.stdout

def norm(s): return " ".join((s or "").split())

def posted_date(text,lang,year):
    s=norm(text).lower().replace(",", " ")
    if lang=="en":
        m=re.fullmatch(r"([a-z]+)\s+(\d{1,2})(?:\s+(20\d{2}))?",s)
        if not m: raise ValueError(f"Invalid published date in CNSC index: {text}")
        month=MONTHS["en"].get(m.group(1)); day=int(m.group(2)); year=int(m.group(3) or year)
    else:
        m=re.fullmatch(r"(\d{1,2})\s+([a-zéûô]+)(?:\s+(20\d{2}))?",s)
        if not m: raise ValueError(f"Invalid published date in CNSC index: {text}")
        day=int(m.group(1)); month=MONTHS["fr"].get(m.group(2)); year=int(m.group(3) or year)
    if not month: raise ValueError(f"Unknown published month in CNSC index: {text}")
    return datetime(year,month,day).date().isoformat()

def file_id(url):
    p=urlsplit(url); m=re.fullmatch(r"/dms/digital-medias/([^/]+\.pdf)/object",p.path)
    if p.scheme!="https" or p.hostname!=DOC_HOST or not m: raise ValueError(f"Invalid CNSC document link: {url}")
    return m.group(1)

def kind(title):
    t=title.lower()
    if "participant funding" in t or "financement des participant" in t: return "participant-funding-notice"
    if "notice of" in t or "avis d'" in t or "avis d’" in t: return "notice"
    if "record of decision" in t or "record of determination" in t or "décision" in t or "decision" in t: return "decision"
    if "agenda" in t or "ordre du jour" in t: return "agenda"
    if "minutes" in t or "procès-verbal" in t: return "minutes"
    if "procedural direction" in t or "directive procédurale" in t: return "procedural-direction"
    return "commission-document"

def native_hearing_id(title,ident):
    match=re.search(r"\b(?:Ref\.?|Réf\.?\s*:?)\s*(20\d{2}-[HM]-\d{1,3})\b",title,re.I)
    if match: return match.group(1)
    match=re.search(r"CMD(20\d{2}|\d{2})[- ]([HM])[- ]?(\d{1,3})",ident,re.I)
    if not match: return None
    year=int(match.group(1)); year=year if year>=1000 else 2000+year
    return f"{year}-{match.group(2).upper()}-{int(match.group(3))}"

def parse_index(body,lang,url,year,limit=PER_LANGUAGE_LIMIT):
    if not body or len(body)>MAX_HTML or re.search(rb"<!\s*ENTITY\b",body,re.I): raise ValueError("Empty, unsafe or oversized CNSC Commission documents index")
    root=tree(body.decode("utf-8-sig")); html=root.find(lambda n:n.tag=="html"); main=root.find(lambda n:n.tag=="main"); h1=main.find(lambda n:n.tag=="h1") if main else None
    if not html or html.attrs.get("lang","").split("-",1)[0]!=lang or not main or not h1 or norm(h1.text()).lower()!="commission documents" and lang=="en" or norm(h1.text()).lower()!="documents de la commission" and lang=="fr": raise ValueError(f"CNSC index identity mismatch: {url}")
    panels=[d for d in main.findall(lambda n:n.tag=="details") if d.find(lambda n:n.tag=="summary") and norm(d.find(lambda n:n.tag=="summary").text())==str(year)]
    if len(panels)!=1: raise ValueError(f"CNSC index does not publish exactly one current-year {year} panel")
    records=[]; panel=panels[0]
    for i,node in enumerate(panel.children):
        if node.tag!="p": continue
        date_node=node.find(lambda n:n.tag in ("strong","b"))
        if not date_node: continue
        date=posted_date(date_node.text(),lang,year)
        if i+1>=len(panel.children) or panel.children[i+1].tag!="ul": continue
        listing=panel.children[i+1]
        for a in listing.findall(lambda n:n.tag=="a" and n.attrs.get("href")):
            title=norm(a.text()); href=a.attrs["href"]
            if not title: continue
            ident=file_id(href)
            # Decode neither PDF nor OCR: link URL and publisher text are the
            # authoritative bounded public bibliographic fields here.
            funding=kind(title)=="participant-funding-notice"
            records.append({"language":lang,"title":title,"publishedAt":date,"fileId":ident,"fileUrl":href,"documentKind":kind(title),"hearingId":native_hearing_id(title,ident),"participantFundingAdvertised":funding,"interventionOpportunity":{"advertisedByNotice":funding,"noticeUrl":href,"deadline":None,"deadlineStatus":"not-extracted-from-linked-PDF"} if funding else None})
    if not records: raise ValueError(f"No source-linked documents parsed in CNSC {lang} {year} panel")
    # Publisher order is newest-first; retain a fixed, deterministic bounded head.
    return records[:limit],len(records)

def normalize_file_id(ident):
    return re.sub(r"-(?:ENG|EN|FRA|FR)(?=\.pdf$)","",ident,flags=re.I)

def collect(_session,acquire):
    observed=datetime.fromisoformat(_session.replace("Z","+00:00")) if isinstance(_session,str) else datetime.now(timezone.utc); year=observed.year
    parsed={}; totals={}
    for lang,url in INDEXES.items():
        body=acquire(url); parsed[lang],totals[lang]=parse_index(body,lang,url,year)
    grouped={}
    for lang in ("en","fr"):
        for row in parsed[lang]:
            key=normalize_file_id(row["fileId"])
            record=grouped.setdefault(key,{"id":"cnsc-"+key.lower().removesuffix(".pdf"),"nativeDocumentId":key,"editions":{},"hearingId":row["hearingId"],"documentKind":row["documentKind"],"participantFundingAdvertised":row["participantFundingAdvertised"]})
            record["editions"][lang]={k:v for k,v in row.items() if k!="language"}
            if row["hearingId"]: record["hearingId"]=row["hearingId"]
            record["participantFundingAdvertised"] |= row["participantFundingAdvertised"]
    records=sorted(grouped.values(),key=lambda r:max(e["publishedAt"] for e in r["editions"].values()),reverse=True)
    if not records: raise ValueError("CNSC bounded sweep returned no record objects")
    funding=[r for r in records if r["participantFundingAdvertised"]]
    sampled=[]; sample_gaps=[]
    for lang in ("en","fr"):
        for category in ("participant-funding-notice","decision"):
            candidate_record=next((r for r in records if set(r["editions"])=={"en","fr"} and r["editions"]["en"]["documentKind"]==category and r["editions"]["fr"]["documentKind"]==category),None)
            candidate=candidate_record["editions"][lang] if candidate_record else None
            if candidate is None: continue
            url=candidate["fileUrl"]
            try:
                binary=acquire(url)
                if not binary.startswith(b"%PDF-"): raise ValueError("CNSC sample document lacks PDF signature")
                candidate["archivedFile"]={"status":"archived","bytes":len(binary),"sha256":sha256(binary).hexdigest()}
                sampled.append({"language":lang,"documentKind":category,"fileId":candidate["fileId"],"url":url,"sha256":sha256(binary).hexdigest()})
            except (OSError,ValueError) as e:
                candidate["archivedFile"]={"status":"unavailable"}
                sample_gaps.append({"url":url,"reason":"sampled-pdf-unavailable","detail":str(e)[:300]})
    gaps=[{"scope":"per-document intervention dates and participant funding criteria","reason":"Notice PDFs are linked with source identifiers, but this bounded collector preserves the source index HTML and does not extract PDF body text.","affectedParticipantFundingNotices":len(funding)},
          {"scope":"historical/current-year panel tail","reason":"Only the newest bounded index rows are included; older records in the current calendar year and all prior-year panels are excluded.","retainedPerLanguage":PER_LANGUAGE_LIMIT,"availableCurrentYearRows":totals}]
    if sample_gaps: gaps.append({"scope":"sampled binary source availability","documents":sample_gaps})
    unpaired=[r["nativeDocumentId"] for r in records if len(r["editions"])!=2]
    if unpaired: gaps.append({"scope":"bilingual edition matches","reason":"These source-native file IDs had no counterpart in the other language's bounded slice.","unpairedDocumentIds":unpaired})
    return {"schemaVersion":1,"collection":COLLECTION,"observedAt":observed.isoformat().replace("+00:00","Z"),"scope":{"issuer":"Canadian Nuclear Safety Commission","sourceSeries":"Commission documents","languages":["en","fr"],"yearPanel":year,"perLanguageLimit":PER_LANGUAGE_LIMIT,"publisherOrdering":"newest publication date first"},"indexes":{k:{"url":v,"language":k,"sourcePageTitle":"Commission documents" if k=="en" else "Documents de la Commission"} for k,v in INDEXES.items()},"records":records,"coverage":{"records":len(records),"documentsByLanguage":{k:len(v) for k,v in parsed.items()},"pairedDocumentIds":sum(len(r["editions"])==2 for r in records),"participantFundingNotices":len(funding),"sampledOriginalPdfs":len(sampled),"sampledPdfEvidence":sampled,"interventionOpportunities":{"noticesAdvertised":len(funding),"deadlinesExtracted":0},"complete":True,"scopeGaps":gaps}}

def verify_archive(output):
    raw=output.read_bytes(); packet=json.loads(raw); root=output.parent/"sources"; digest=sha256(raw).hexdigest()
    if (root/"inventories"/COLLECTION/f"{digest}.json").read_bytes()!=raw: raise ValueError("Manifest differs from archived inventory")
    receipts={x["url"]:x for x in packet["sources"]}
    def replay(url):
        _,limit=policy(url); receipt=receipts.pop(url,None)
        if receipt is None: raise ValueError(f"Missing source receipt: {url}")
        key,size=receipt["sha256"],receipt["bytes"]; path=root/"objects"/key[:2]/key
        if not re.fullmatch("[a-f0-9]{64}",key) or not 0<size<=limit or path.is_symlink() or not path.is_file() or path.stat().st_size!=size: raise ValueError(f"Invalid source object: {url}")
        body=path.read_bytes()
        if sha256(body).hexdigest()!=key: raise ValueError(f"Source hash mismatch: {url}")
        return body
    expected=collect(packet["observedAt"],replay); expected["observedAt"]=packet["observedAt"]
    if receipts or expected!={k:v for k,v in packet.items() if k!="sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection":COLLECTION,"manifestSha256":digest,"coverage":packet["coverage"],"sourcesVerified":len(packet["sources"])}

def main():
    p=argparse.ArgumentParser(description=__doc__); g=p.add_mutually_exclusive_group(required=True); g.add_argument("--output",type=Path); g.add_argument("--verify-archive",type=Path); a=p.parse_args()
    try: print(json.dumps(verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output,None,collect,fetch),ensure_ascii=False))
    except (OSError,ValueError,KeyError,TypeError,subprocess.TimeoutExpired) as e: p.error(str(e))
if __name__=="__main__": main()
