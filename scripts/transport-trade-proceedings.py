#!/usr/bin/env python3
"""Archive bounded CTA and CITT transport/trade proceedings publisher routes."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.request import Request, urlopen
from urllib.parse import urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION="transport-trade-proceedings"
CTA={"en":"https://otc-cta.gc.ca/eng/rulings-and-determinations","fr":"https://otc-cta.gc.ca/fra/decisions-et-determinations"}
CITT_ACTIVE={"en":"https://www.citt-tcce.gc.ca/en/anti-dumping-injury-inquiries/active-dumping-and-subsidizing-cases","fr":"https://www.citt-tcce.gc.ca/fr/enquetes-dommage-antidumping/affaires-dumping-et-subventionnement-en-cours"}
CITT_UNPUBLISHED={"en":"https://www.citt-tcce.gc.ca/en/about-tribunal/list-tribunal-decisions-not-yet-published","fr":"https://www.citt-tcce.gc.ca/fr/propos-du-tribunal/liste-decisions-du-tribunal-pas-encore-publiees"}
CTA_CASES="https://portail-portal.otc-cta.gc.ca/api/CurrentAdjudicationCases"
CITT_HOSTS={"www.citt-tcce.gc.ca","decisions.citt-tcce.gc.ca"}
MAX_HTML=4*1024*1024
DOCKET_RE=re.compile(r"\b(?:NQ|PI|RR|PR|AP|EA|EP|GC|EI|N|TR)-\d{4}-\d{3}(?:/\d{3})*\b",re.I)

def policy(url):
    if url==CTA_CASES: return "application/json",MAX_HTML
    if url in set(CITT_ACTIVE.values())|set(CITT_UNPUBLISHED.values()): return "text/html",MAX_HTML
    p=urlsplit(url)
    if p.scheme=="https" and p.hostname=="decisions.citt-tcce.gc.ca" and not p.query and not p.fragment and re.fullmatch(r"/citt-tcce/[acp]/(?:en|fr)/item/\d+/index\.do",p.path): return "text/html",MAX_HTML
    raise ValueError(f"Unexpected CTA/CITT source URL: {url}")

def fetch(url):
    media,limit=policy(url)
    if url==CTA_CASES:
        req=Request(url,headers={"Accept":"application/json","User-Agent":"Mozilla/5.0"})
        with urlopen(req,timeout=20) as response:
            body=response.read(limit+1); typ=response.headers.get_content_type(); status=response.status
        if status!=200 or typ!="application/json" or not 0<len(body)<=limit: raise OSError(f"Publisher source unavailable or invalid: {url} (HTTP {status})")
        return body
    r=subprocess.run(["curl","--disable","--silent","--show-error","--globoff","--proto","=https","--connect-timeout","5","--max-time","20","--max-filesize",str(limit),"--fail","--write-out","%{stderr}\\n%{http_code} %{content_type}",url],capture_output=True,timeout=23)
    lines=r.stderr.decode("utf8","replace").strip().splitlines(); status,_,typ=(lines[-1] if lines else "").partition(" ")
    if r.returncode or status!="200" or typ.partition(";")[0].strip().lower()!=media or not 0<len(r.stdout)<=limit: raise OSError(f"Publisher source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout

def norm(s): return " ".join((s or "").split())
def docket_ids(text): return list(dict.fromkeys(m.group(0).upper() for m in DOCKET_RE.finditer(text)))

def root_identity(body,url,lang,expected_title=None):
    if not body or len(body)>MAX_HTML or re.search(rb"<!\s*ENTITY\b",body,re.I): raise ValueError("Empty, unsafe or oversized tribunal HTML")
    root=tree(body.decode("utf-8-sig")); html=root.find(lambda n:n.tag=="html")
    can=[n.attrs.get("href") for n in root.findall(lambda n:n.tag=="link" and n.attrs.get("rel")=="canonical")]
    if not html or html.attrs.get("lang","").split("-",1)[0]!=lang or can!=[url]: raise ValueError(f"Tribunal page canonical or language mismatch: {url}")
    title=next((norm(n.text()) for n in root.findall(lambda n:n.tag=="title")),"")
    h1=root.find(lambda n:n.tag=="h1"); heading=norm(h1.text()) if h1 else ""
    if expected_title and expected_title.lower() not in (title+" "+heading).lower(): raise ValueError(f"Unexpected tribunal page title for {url}: {title} {heading}")
    return root,title,heading

def modified_at(root):
    n=root.find(lambda n:n.tag=="meta" and n.attrs.get("name","").lower()=="dcterms.modified")
    return n.attrs.get("content") if n else None

def cta_cases(body):
    if not body or len(body)>MAX_HTML: raise ValueError("Empty or oversized CTA case API response")
    data=json.loads(body)
    if isinstance(data,str): data=json.loads(data)
    if not isinstance(data,list) or not data: raise ValueError("CTA current-case API did not return a nonempty array")
    rows=[]
    for x in data:
        if not isinstance(x,dict) or not isinstance(x.get("caseId"),(str,int)) or not x.get("caseNumber"):
            raise ValueError("CTA current-case API row lacks native case identifiers")
        # Deliberately omit applicant/respondent names and all disability fields.
        rows.append({"id":"cta-"+str(x["caseId"]),"agency":"CTA","caseId":str(x["caseId"]),"caseNumber":str(x["caseNumber"]),"recordKind":"current-adjudication-case","status":{"en":x.get("adjudicationStatusEn"),"fr":x.get("adjudicationStatusFr")},"pleadingsStartDate":x.get("pleadingsStartDateString"),"pleadingsCloseDate":x.get("pleadingsCloseDateString"),"targetDate":x.get("targetDateString"),"targetDateKind":"estimated" if "estimated" in str(x.get("adjudicationStatusEn","")).lower() or "prévue" in str(x.get("adjudicationStatusFr","")).lower() else "publisher-supplied","legislativeReference":{"en":x.get("legislativeReferenceEn"),"fr":x.get("legislativeReferenceFr")},"sourceUrl":CTA_CASES})
    return rows

def active_citt(body,url,lang):
    expected="active dumping and subsidizing cases" if lang=="en" else "affaires de dumping et subventionnement en cours"
    root,title,_=root_identity(body,url,lang,expected); section=""
    records=[]
    for n in root.walk():
        if n.tag=="h2": section=norm(n.text())
        if n.tag!="table": continue
        cap=n.find(lambda x:x.tag=="caption")
        caption=norm(cap.text()) if cap else ""
        ids=docket_ids(caption)
        if not ids: continue
        timeline=[]; participation=[]
        for tr in n.findall(lambda x:x.tag=="tr"):
            cells=tr.findall(lambda x:x.tag in ("th","td"))
            if len(cells)<2 or norm(cells[0].text()).lower() in {"document","document"}: continue
            label=norm(cells[0].text()); date_text=norm(cells[1].text())
            if not label: continue
            links=[{"label":norm(a.text()),"url":a.attrs["href"]} for a in cells[0].findall(lambda x:x.tag=="a" and x.attrs.get("href"))]
            item={"documentKind":label,"dateText":date_text,"links":links}
            timeline.append(item)
            if links and any(k in label.lower() for k in ("questionnaire","public hearing","hearing","interrogatoire","audience")):
                participation.extend({"kind":label,"url":x["url"]} for x in links)
        for ident in ids:
            records.append({"agency":"CITT","docketId":ident,"sourceStatus":"active-case-index","procedureCategory":section,"title":caption,"language":lang,"sourceUrl":url,"publisherModifiedAt":modified_at(root),"timeline":timeline,"participationLinks":participation})
    if not records: raise ValueError(f"CITT active cases page yielded no docket records: {url}")
    return records,title

def unpublished_citt(body,url,lang,year):
    expected="list of tribunal decisions not yet published" if lang=="en" else "liste de décisions du tribunal pas encore publiées"
    root,title,_=root_identity(body,url,lang,expected); section=""; out=[]
    for n in root.walk():
        if n.tag=="h2": section=norm(n.text())
        if n.tag!="table": continue
        for tr in n.findall(lambda x:x.tag=="tr"):
            cells=tr.findall(lambda x:x.tag in ("th","td"))
            if len(cells)<3: continue
            docket_text=norm(cells[0].text()); ids=docket_ids(docket_text)
            if not ids: continue
            subject=norm(cells[1].text()); label=norm(cells[2].text())
            if not any(id.split("-")[1]==str(year) for id in ids): continue
            links=[a.attrs["href"] for a in cells[0].findall(lambda x:x.tag=="a" and x.attrs.get("href"))]
            for ident in ids:
                for link in links or [None]:
                    out.append({"agency":"CITT","docketId":ident,"sourceStatus":"issued-not-yet-published","procedureCategory":section,"subject":subject,"documentDescription":label,"language":lang,"sourceUrl":url,"publisherModifiedAt":modified_at(root),"linkedOriginalUrl":link})
    if not out: raise ValueError(f"CITT issued-not-published page yielded no current-year dockets: {url}")
    return out,title

def merge_citt(rows):
    grouped={}
    for r in rows:
        key=r["docketId"]
        item=grouped.setdefault(key,{"id":"citt-"+r["docketId"].lower(),"agency":"CITT","docketId":r["docketId"],"procedureCategory":r["procedureCategory"],"procedureCategories":[],"status":[],"editions":{},"timeline":[],"participationLinks":[],"documents":[],"sources":[]})
        if r["procedureCategory"] not in item["procedureCategories"]: item["procedureCategories"].append(r["procedureCategory"])
        if r["sourceStatus"] not in item["status"]: item["status"].append(r["sourceStatus"])
        item["sources"].append({"url":r["sourceUrl"],"modifiedAt":r.get("publisherModifiedAt")})
        if r.get("sourceStatus")=="active-case-index":
            item["editions"][r["language"]]={"title":r["title"],"sourceUrl":r["sourceUrl"],"timeline":r["timeline"],"participationLinks":r["participationLinks"]}
            item["timeline"].extend({**x,"language":r["language"]} for x in r["timeline"])
            item["participationLinks"].extend({**x,"language":r["language"]} for x in r["participationLinks"])
        else:
            item["documents"].append({"subject":r["subject"],"description":r["documentDescription"],"language":r["language"],"sourcePage":r["sourceUrl"],"originalUrl":r["linkedOriginalUrl"]})
    for item in grouped.values():
        # Deduplicate exact mirrors encountered across paired publisher pages.
        item["sources"]=[dict(t) for t in sorted({tuple(sorted(x.items())) for x in item["sources"]})]
    return list(grouped.values())

def collect(_session,acquire):
    observed=datetime.fromisoformat(_session.replace("Z","+00:00")) if isinstance(_session,str) else datetime.now(timezone.utc)
    year=observed.year
    source_gaps=[]; cta=[]; citt=[]; active_totals={}; unpublished_totals={}; details=[]
    try: cta=cta_cases(acquire(CTA_CASES))
    except (OSError,ValueError,subprocess.TimeoutExpired,UnicodeDecodeError):
        source_gaps.append({"url":CTA_CASES,"reason":"optional-anonymous-api-unavailable","detail":"The official CTA case API was not available to this acquisition; CITT required evidence is retained independently."})
    def obtain(url,strict=False):
        try: return acquire(url)
        except (OSError,ValueError,subprocess.TimeoutExpired) as e:
            gap={"url":url,"reason":"anonymous-publisher-fetch-failed","detail":str(e)[:400]}
            source_gaps.append(gap)
            if strict: raise
            return None
    for lang,url in CITT_ACTIVE.items():
        b=obtain(url,strict=True); active,title=active_citt(b,url,lang); citt.extend(active); active_totals[lang]=len(active)
    for lang,url in CITT_UNPUBLISHED.items():
        b=obtain(url,strict=True); docs,title=unpublished_citt(b,url,lang,year); citt.extend(docs); unpublished_totals[lang]=len(docs)
    # Archive one source-native active case original in each language where the
    # index directly exposes a public tribunal item URL.
    for lang in ("en","fr"):
        candidate=next((link["url"] for r in citt if r.get("sourceStatus")=="active-case-index" and r["language"]==lang for row in r["timeline"] for link in row["links"] if link["url"].startswith("https://decisions.citt-tcce.gc.ca/")),None)
        if candidate:
            b=obtain(candidate)
            if b is not None:
                root,title,heading=root_identity(b,candidate,lang)
                details.append({"language":lang,"url":candidate,"title":title,"sha256":sha256(b).hexdigest(),"bytes":len(b)})
    records=cta+merge_citt(citt)
    if not records: raise ValueError("CITT public indexes yielded no docket records")
    scope_gaps=[{"scope":"CITT active procurement notices and live e-registry filings","reason":"This first bounded sweep includes active trade-remedy case tables and current-year issued-not-yet-published docket rows; a separate complete procurement-notice and e-registry inventory is not included."},
                {"scope":"CTA general rulings and determinations catalogue","reason":"The current-case API does not represent the complete CTA decisions/proceedings catalogue.","affectedSources":list(CTA.values())}]
    return {"schemaVersion":1,"collection":COLLECTION,"observedAt":observed.isoformat().replace("+00:00","Z"),"scope":{"agencies":["Canadian Transportation Agency","Canadian International Trade Tribunal"],"languages":["en","fr"],"cittYearWindow":year,"cittSources":["active dumping/subsidizing cases","issued decisions not yet published"],"ctaSource":"Current adjudication cases API"},"indexes":{"ctaCurrentCases":CTA_CASES,"cittActiveCases":CITT_ACTIVE,"cittIssuedNotPublished":CITT_UNPUBLISHED},"records":records,"coverage":{"records":len(records),"cittActiveDocketsByLanguage":active_totals,"cittIssuedUnpublishedRowsByLanguage":unpublished_totals,"cittOriginalRecordsArchived":len(details),"cittOriginalEvidence":details,"ctaPagesReached":int(bool(cta)),"ctaRecords":len(cta) if cta else None,"complete":bool(merge_citt(citt) and len(active_totals)==2 and len(unpublished_totals)==2),"familyComplete":False,"sourceGaps":source_gaps,"scopeGaps":scope_gaps}}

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
    expected=collect(packet["observedAt"],replay)
    if receipts or expected!={k:v for k,v in packet.items() if k!="sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection":COLLECTION,"manifestSha256":digest,"coverage":packet["coverage"],"sourcesVerified":len(packet["sources"])}

def main():
    p=argparse.ArgumentParser(description=__doc__); g=p.add_mutually_exclusive_group(required=True); g.add_argument("--output",type=Path); g.add_argument("--verify-archive",type=Path); a=p.parse_args()
    try: print(json.dumps(verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output,None,collect,fetch),ensure_ascii=False))
    except (OSError,ValueError,KeyError,TypeError,subprocess.TimeoutExpired) as e: p.error(str(e))
if __name__=="__main__": main()
