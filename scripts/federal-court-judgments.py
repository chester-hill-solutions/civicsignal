#!/usr/bin/env python3
"""Archive a bounded bilingual cohort of official federal court decision listings."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
from html import unescape
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION = "federal-court-judgments"
SCC = {"en": "https://www.scc-csc.ca/judgments-jugements/cb/", "fr": "https://www.scc-csc.ca/fr/judgments-jugements/cb/"}
FC = {"en": "https://www.fct-cf.ca/en/pages/media/news-bulletins", "fr": "https://www.fct-cf.ca/fr/pages/medias/communiques"}
FCA = {"en": "https://www.fca-caf.ca/en/pages/decisions/plain-language-decision-summaries", "fr": "https://www.fca-caf.ca/fr/pages/decisions/resumes-des-decisions-en-langue-accessible"}
INDEXES = {**{f"scc-{k}": v for k,v in SCC.items()}, **{f"fc-{k}": v for k,v in FC.items()}, **{f"fca-{k}": v for k,v in FCA.items()}}
MAX_HTML = 8 * 1024 * 1024
MAX_PDF = 20 * 1024 * 1024

def policy(url):
    if url in INDEXES.values(): return "text/html", MAX_HTML
    p = urlsplit(url)
    if p.scheme == "https" and p.netloc == "www.fct-cf.ca" and p.path.startswith("/Content/assets/pdf/base/") and not p.query and not p.fragment and re.search(r"T-503-17.*\.pdf$", p.path, re.I): return "application/pdf", MAX_PDF
    raise ValueError(f"Unexpected court source URL: {url}")

def fetch(url):
    media, limit = policy(url)
    r = subprocess.run(["curl", "--disable", "--silent", "--show-error", "--globoff", "--proto", "=https", "--connect-timeout", "5", "--max-time", "20", "--max-filesize", str(limit), "--fail", "--write-out", "%{stderr}\\n%{http_code} %{content_type}", url], capture_output=True, timeout=23)
    lines = r.stderr.decode("utf8", "replace").strip().splitlines(); status, _, typ = (lines[-1] if lines else "").partition(" ")
    accepted = {media, "application/octet-stream"} if media == "application/pdf" else {media}
    if r.returncode or status != "200" or typ.partition(";")[0].strip().lower() not in accepted or not 0 < len(r.stdout) <= limit:
        raise OSError(f"Court publisher source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout

def norm(s): return " ".join(unescape(s or "").replace("\xa0", " ").split())
def parse_html(body):
    if not 0 < len(body) <= MAX_HTML: raise ValueError("Empty or oversized court HTML")
    return tree(body.decode("utf-8-sig"))

def scc_rows(body, lang):
    root=parse_html(body); h=root.find(lambda n:n.tag=="h1")
    if not h or not re.search(r"(?i)(case in brief|cause en bref)",norm(h.text())): raise ValueError(f"SCC index identity missing ({lang})")
    rows=[]
    for tr in root.findall(lambda n:n.tag=="tr"):
        cells=tr.findall(lambda n:n.tag in ("td","th"))
        if len(cells)<4: continue
        citation=norm(cells[3].text()); m=re.fullmatch(r"(\d{4}) (SCC|CSC) (\d+)",citation)
        if not m: continue
        a=cells[1].find(lambda n:n.tag=="a" and n.attrs.get("href"))
        if not a: continue
        detail=urljoin(SCC[lang],a.attrs["href"]); p=urlsplit(detail)
        if p.netloc!="www.scc-csc.ca" or p.query or p.fragment: continue
        rows.append({"recordType":"case-in-brief-index-entry","court":"Supreme Court of Canada","language":lang,"date":norm(cells[0].text()),"caseName":norm(a.text()),"caseNumber":norm(cells[2].text()),"publisherCitation":citation,"neutralCitation":f"{m.group(1)} SCC {m.group(3)}","summaryUrl":detail,"indexUrl":SCC[lang],"fullDecisionUrl":None,"evidenceNote":"Official Case in Brief summary listing; this is not the Court's reasons for judgment."})
    if not rows: raise ValueError(f"SCC index has no cited entries ({lang})")
    return rows

def fc_rows(body, lang):
    root=parse_html(body); h=root.find(lambda n:n.tag=="h1")
    if not h or not re.search(r"(?i)(news bulletins|communiqu[eé]s)",norm(h.text())): raise ValueError(f"Federal Court bulletin index identity missing ({lang})")
    rows=[]
    candidate_rows=[]
    for link in root.findall(lambda n:n.tag=="a" and n.attrs.get("href")):
        if "/Content/assets/pdf/base/" not in link.attrs["href"]: continue
        node=link
        while node and node.tag!="tr": node=node.parent
        if node and node not in candidate_rows: candidate_rows.append(node)
    for tr in candidate_rows:
        text=norm(tr.text()); cited=re.search(r"\b(\d{4})\s*(FC|CF)\s*(\d+)(?!\d)",text); citations=[f"{cited.group(1)} FC {cited.group(3)}"] if cited else []
        links=tr.findall(lambda n:n.tag=="a" and n.attrs.get("href")); pdf=None; decision=None
        for a in links:
            href=urljoin(FC[lang],a.attrs["href"]); p=urlsplit(href)
            if p.netloc=="www.fct-cf.ca" and p.path.startswith("/Content/assets/pdf/base/") and p.path.lower().endswith(".pdf"): pdf=href
            elif "decisions.fct-cf.gc.ca" in p.netloc: decision=href
        if not pdf: continue
        docket=re.search(r"\b([A-Z]-\d+-\d+)\b",text)
        date_node=tr.find(lambda n:n.tag=="td" and (n.attrs.get("data-sort") or re.search(r"\b20\d\d-\d\d-\d\d\b",n.text())))
        date=(date_node.attrs.get("data-sort") if date_node else None) or (norm(date_node.text()) if date_node else None)
        rows.append({"recordType":"federal-court-decision-index-entry","court":"Federal Court","language":lang,"publisherCitation":cited.group(0) if cited else None,"neutralCitation":citations[0] if citations else None,"docket":docket.group(1) if docket else None,"date":date,"indexUrl":FC[lang],"decisionPdfUrl":pdf,"publisherDecisionUrl":decision,"evidenceNote":"Decision PDF is directly linked from the official Federal Court bulletin index; citation is null when the linked bulletin row does not display one."})
    if not rows: raise ValueError(f"Federal Court index has no linked decision rows ({lang})")
    return rows

def fca_rows(body,lang):
    root=parse_html(body); h=root.find(lambda n:n.tag=="h1")
    if not h or not re.search(r"(?i)(plain-language decision summaries|résumés des décisions|resumes des decisions)",norm(h.text())): raise ValueError(f"FCA summary index identity missing ({lang})")
    rows=[]
    for tr in root.findall(lambda n:n.tag=="tr"):
        text=norm(tr.text()); cited=re.search(r"\b(20\d\d)\s*(FCA|CAF)\s*(\d+)(?!\d)",text)
        if not cited: continue
        links=tr.findall(lambda n:n.tag=="a" and n.attrs.get("href")); summary=next((urljoin(FCA[lang],a.attrs["href"]) for a in links if "fca-caf.ca" in urlsplit(urljoin(FCA[lang],a.attrs["href"])).netloc),None)
        decision=next((urljoin(FCA[lang],a.attrs["href"]) for a in links if urlsplit(urljoin(FCA[lang],a.attrs["href"])).netloc in ("decisions.fca-caf.gc.ca","decisions.fca-caf.ca")),None)
        if not summary: continue
        rows.append({"recordType":"appeal-court-plain-language-summary-index-entry","court":"Federal Court of Appeal","language":lang,"publisherCitation":f"{cited.group(1)} {cited.group(2)} {cited.group(3)}","neutralCitation":f"{cited.group(1)} FCA {cited.group(3)}","displayedText":text,"summaryUrl":summary,"fullDecisionUrl":decision,"indexUrl":FCA[lang],"evidenceNote":"Court states these staff-prepared plain-language summaries are not part of its reasons and are not for legal proceedings."})
    if not rows: raise ValueError(f"FCA summary index has no cited entries ({lang})")
    return rows

def collect(_session, acquire):
    records=[]; stats={}; paired={}; pdf_rows={}
    for lang in ("en","fr"):
        raw=acquire(SCC[lang]); rows=scc_rows(raw,lang); records+=rows; stats[f"scc-{lang}"]={"status":"archived","rows":len(rows),"url":SCC[lang]}
        raw=acquire(FC[lang]); rows=fc_rows(raw,lang); records+=rows; stats[f"fc-{lang}"]={"status":"archived","rows":len(rows),"url":FC[lang]}
        match=next((r for r in rows if r.get("docket")=="T-503-17"),None)
        if not match: raise ValueError(f"Bilingual sample T-503-17 / 2025 FC 1978 missing from {lang} index")
        try:
            pdf=acquire(match["decisionPdfUrl"])
            if not pdf.startswith(b"%PDF-"): raise ValueError("Linked Federal Court decision is not a PDF")
            receipt={"status":"archived","sha256":sha256(pdf).hexdigest(),"bytes":len(pdf)}
            records.append({"recordType":"federal-court-decision-original","court":"Federal Court","language":lang,"neutralCitation":match["neutralCitation"],"docket":match["docket"],"date":match["date"],"decisionUrl":match["decisionPdfUrl"],"indexUrl":FC[lang],"original":receipt,"evidenceNote":"Original decision PDF bytes archived from the bilingual official court bulletin link; citation retained only where that row displays it."})
            paired[lang]={"status":"archived","url":match["decisionPdfUrl"],"bytes":len(pdf)}; pdf_rows[lang]=match["decisionPdfUrl"]
        except (OSError,ValueError) as e: paired[lang]={"status":"unavailable","url":match["decisionPdfUrl"],"detail":str(e)[:400]}
    for lang in ("en","fr"):
        raw=acquire(FCA[lang]); rows=fca_rows(raw,lang); records+=rows; stats[f"fca-{lang}"]={"status":"archived","rows":len(rows),"url":FCA[lang]}
    original_pair=all(x.get("status")=="archived" for x in paired.values())
    coverage={"indexes":stats,"pairedFederalCourtDecisionOriginals":paired,"complete":original_pair,"completeAppliesTo":"both-language SCC, Federal Court bulletin and Federal Court of Appeal summary indexes plus paired T-503-17 official Federal Court decision PDFs","taxCourt":{"status":"not-covered","note":"Tax Court of Canada decision indexes are outside this bounded first cohort."},"limitations":["SCC Case in Brief listings are summaries, not reasons for judgment.","Federal Court of Appeal index exposes plain-language summaries; full decision endpoints are not claimed archived.","Docket and neutral citation fields appear only when explicit in the Federal Court bulletin row."]}
    return {"schemaVersion":1,"collection":COLLECTION,"observedAt":datetime.now(timezone.utc).isoformat().replace("+00:00","Z"),"scope":{"languages":["en","fr"],"sampledFederalCourtDocket":"T-503-17","completeMeans":"all configured bilingual indexes captured and both linked sample decision PDFs archived"},"coverage":coverage,"records":records}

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
    p=argparse.ArgumentParser(description=__doc__); g=p.add_mutually_exclusive_group(required=True); g.add_argument("--output",type=Path); g.add_argument("--verify-archive",type=Path); a=p.parse_args()
    try: print(json.dumps(verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output,None,collect,fetch)))
    except (OSError,ValueError,KeyError,TypeError,subprocess.TimeoutExpired) as e: p.error(str(e))
if __name__=="__main__": main()
