#!/usr/bin/env python3
"""Archive SSHRC Connection Grants calls and bilingual competition evidence."""
import argparse
import ast
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urljoin, urlsplit

from lib.html_tree import tree
from lib.parliament_intake import archive_inventory

COLLECTION="sshrc-funding-opportunities"
BASE="https://sshrc-crsh.canada.ca"
INDEXES={"en":BASE+"/en/funding/opportunities.aspx","fr":BASE+"/fr/financement/occasions.aspx"}
DATA=BASE+"/documents/json/funding/opportunities/opportunities.js"
STATUS_SCRIPT=BASE+"/_Scripts/searchTool.js"
HOST="sshrc-crsh.canada.ca"
MAX=3*1024*1024
DETAIL={"en":BASE+"/en/funding/opportunities/connection-grants.aspx","fr":BASE+"/fr/financement/occasions/subventions-connexion.aspx"}

def policy(url):
    p=urlsplit(url)
    allowed=set(INDEXES.values())|{DATA,STATUS_SCRIPT}|set(DETAIL.values())
    if url in allowed: return MAX
    if p.scheme=="https" and p.hostname==HOST and not p.fragment and not p.query and p.path.endswith(".aspx") and ("/connection-grants/" in p.path or "/subventions-connexion/" in p.path) and re.search(r"/20\d\d/(?:competition|concours)\.aspx$",p.path): return MAX
    raise ValueError(f"Unexpected SSHRC source URL: {url}")

def fetch(url):
    limit=policy(url)
    r=subprocess.run(["curl","--disable","--silent","--show-error","--globoff","--proto","=https","--connect-timeout","5","--max-time","20","--max-filesize",str(limit),"--fail","--write-out","%{stderr}\\n%{http_code} %{content_type}",url],capture_output=True,timeout=23)
    lines=r.stderr.decode("utf8","replace").strip().splitlines(); status,_,typ=(lines[-1] if lines else "").partition(" ")
    media=typ.partition(";")[0].strip().lower()
    if r.returncode or status!="200" or media not in {"text/html","text/javascript","application/javascript","text/plain"} or not 0<len(r.stdout)<=limit: raise OSError(f"SSHRC source unavailable or invalid: {url} (HTTP {status or 'no response'})")
    return r.stdout

class JsData:
    """Parse the publisher's JSON-like ES module data (objects, arrays, scalars)."""
    def __init__(self, text): self.s=text.lstrip("\ufeff"); self.i=0
    def ws(self):
        while self.i<len(self.s):
            if self.s[self.i].isspace() or self.s[self.i]==";": self.i+=1
            elif self.s.startswith("//",self.i):
                j=self.s.find("\n",self.i); self.i=len(self.s) if j<0 else j+1
            elif self.s.startswith("/*",self.i):
                j=self.s.find("*/",self.i+2)
                if j<0: raise ValueError("Unclosed comment in SSHRC data module")
                self.i=j+2
            else: break
    def string(self):
        q=self.s[self.i]; start=self.i; self.i+=1; esc=False
        while self.i<len(self.s):
            c=self.s[self.i]; self.i+=1
            if c==q and not esc: break
            if c=="\\" and not esc: esc=True
            else: esc=False
        else: raise ValueError("Unclosed string in SSHRC data module")
        token=self.s[start:self.i]
        try: return ast.literal_eval(token)
        except Exception as e: raise ValueError("Invalid string in SSHRC data module") from e
    def value(self):
        self.ws()
        if self.i>=len(self.s): raise ValueError("Unexpected end of SSHRC data module")
        c=self.s[self.i]
        if c in "{[":
            close="}" if c=="{" else "]"; self.i+=1; out={} if c=="{" else []
            while True:
                self.ws()
                if self.i<len(self.s) and self.s[self.i]==close: self.i+=1; return out
                if c=="{":
                    key=self.string() if self.s[self.i] in "\"'" else self.ident()
                    self.ws()
                    if self.i>=len(self.s) or self.s[self.i] != ":": raise ValueError("Expected property colon in SSHRC module")
                    self.i+=1; out[key]=self.value()
                else: out.append(self.value())
                self.ws()
                if self.i<len(self.s) and self.s[self.i]==",": self.i+=1; continue
                if self.i<len(self.s) and self.s[self.i]==close: self.i+=1; return out
                raise ValueError("Malformed SSHRC data array/object")
        if c in "\"'": return self.string()
        if c.isdigit() or c=="-":
            m=re.match(r"-?\d+(?:\.\d+)?",self.s[self.i:]); self.i+=len(m.group(0)); return float(m.group(0)) if "." in m.group(0) else int(m.group(0))
        word=self.ident()
        if word=="true": return True
        if word=="false": return False
        if word=="null": return None
        raise ValueError(f"Unsupported value in SSHRC module: {word}")
    def ident(self):
        m=re.match(r"[A-Za-z_$][A-Za-z0-9_$-]*",self.s[self.i:])
        if not m: raise ValueError("Malformed identifier in SSHRC data module")
        self.i+=len(m.group(0)); return m.group(0)
    def parse(self):
        self.ws()
        if self.s.startswith("export default",self.i): self.i+=len("export default")
        return self.value()

def norm(s): return " ".join((s or "").split())
def html_identity(body,url,lang,expected_title=None):
    if not body or len(body)>MAX or re.search(rb"<!\s*ENTITY\b",body,re.I): raise ValueError("Empty, unsafe or oversized SSHRC HTML")
    root=tree(body.decode("utf-8-sig")); canon=[n.attrs.get("href") for n in root.findall(lambda n:n.tag=="link" and "canonical" in n.attrs.get("rel","").split())]
    html=root.find(lambda n:n.tag=="html"); h1=root.find(lambda n:n.tag=="h1")
    if canon!=[url] or not html or html.attrs.get("lang","").split("-",1)[0]!=lang or not h1: raise ValueError(f"SSHRC canonical, language or title evidence mismatch for {url}")
    title=norm(h1.text())
    if expected_title and expected_title.lower() not in title.lower(): raise ValueError(f"Unexpected SSHRC page title: {title}")
    return root,title

def parse_competition(body,url,lang,expected_deadlines):
    root,title=html_identity(body,url,lang,"Connection Grants" if lang=="en" else "Subventions Connexion")
    hidden=root.find(lambda n:n.tag=="span" and n.attrs.get("id","").endswith("thisDeadline"))
    if not hidden or not re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d",norm(hidden.text())): raise ValueError("SSHRC competition page lacks dated thisDeadline evidence")
    current=norm(hidden.text())
    if current!=expected_deadlines[-1]: raise ValueError("SSHRC competition page current deadline does not match publisher-listed final deadline")
    return {"title":title,"currentDeadline":current,"canonicalUrl":url}

def detail_deadlines(root,year,expected):
    published=[]
    for n in root.findall(lambda n:n.attrs.get("data-deadline")):
        d=n.attrs["data-deadline"]
        if n.attrs.get("data-link")!=str(year): continue
        if re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d",d): published.append(d)
    published=list(dict.fromkeys(published))
    if published!=expected: raise ValueError("SSHRC data module and bilingual grant detail deadline fields do not agree")
    return published

def collect(_session,acquire):
    bodies={}; receipts={}
    for lang,url in INDEXES.items():
        b=acquire(url); bodies[url]=b; root,title=html_identity(b,url,lang,"funding opportunities" if lang=="en" else "occasions de financement")
        scripts=[n.attrs.get("src","") for n in root.findall(lambda n:n.tag=="script" and n.attrs.get("src"))]
        if not any("/_Scripts/searchTool.js" in x for x in scripts): raise ValueError(f"SSHRC {lang} index does not load its official opportunity table script")
        receipts["index-"+lang]={"url":url,"title":title}
    js=acquire(STATUS_SCRIPT); bodies[STATUS_SCRIPT]=js
    if b"createTextNode(\" Competition open\")" not in js and b"Competition open" not in js: raise ValueError("SSHRC listing status behavior not recognized")
    # The official table script imports this exact first-party module.
    for lang,body in ((k,bodies[v]) for k,v in INDEXES.items()):
        root,_=html_identity(body,INDEXES[lang],lang)
        scr=[n.attrs.get("src","") for n in root.findall(lambda n:n.tag=="script" and n.attrs.get("src")) if "/_Scripts/searchTool.js" in n.attrs.get("src","")]
        if len(scr)!=1: raise ValueError("SSHRC index must reference exactly one table script")
    module=acquire(DATA); bodies[DATA]=module
    if b'import("/documents/json/funding/opportunities/opportunities.js?t="' not in js or b"export default" not in module: raise ValueError("SSHRC official opportunity data module not validated")
    data=JsData(module.decode("utf-8-sig")).parse()
    opportunities=data.get("opportunities") if isinstance(data,dict) else None
    if not isinstance(opportunities,list): raise ValueError("SSHRC data module has no opportunity records")
    matches=[x for x in opportunities if norm(x.get("title",{}).get("en"))=="Connection Grants"]
    if len(matches)!=1: raise ValueError("SSHRC Connection Grants native record missing or ambiguous")
    item=matches[0]
    if not {"en","fr"} <= set(item.get("link",{})) or not {"en","fr"} <= set(item.get("title",{})): raise ValueError("SSHRC grant has incomplete bilingual labels or URLs")
    if urljoin(BASE,item["link"]["en"])!=DETAIL["en"] or urljoin(BASE,item["link"]["fr"])!=DETAIL["fr"]: raise ValueError("SSHRC grant detail URLs differ from the configured native series")
    competitions=item.get("competitions")
    if not isinstance(competitions,list) or not competitions: raise ValueError("SSHRC Connection Grants has no published competitions")
    # Select the current upcoming series exactly as the publisher's search
    # script does: the first dated, linked competition not past the snapshot
    # clock is open; later competitions are upcoming. Preserve source deadlines.
    observed=datetime.fromisoformat(_session.replace("Z","+00:00")) if isinstance(_session,str) else datetime.now(timezone.utc)
    now=observed.replace(tzinfo=None)
    eligible=[]
    for c in competitions:
        deadline=c.get("deadline")
        if isinstance(deadline,str) and re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d",deadline) and deadline>=now.strftime("%Y-%m-%dT%H:%M:%S") and c.get("link",{}).get("en"):
            eligible.append(c)
    if not eligible: raise ValueError("SSHRC Connection Grants has no publisher-linked future competition")
    # SSHRC groups these four 2027 dates under one competition page.
    year=eligible[0].get("year"); year_calls=[c for c in competitions if c.get("year")==year and c.get("deadline") and c["deadline"]>=now.strftime("%Y-%m-%dT%H:%M:%S")]
    expected=[c["deadline"] for c in year_calls]
    comp_en=urljoin(BASE,year_calls[0]["link"]["en"]); comp_fr=urljoin(BASE,year_calls[0]["link"]["fr"])
    # Verify each bilingual page's canonical and all publisher-declared deadline fields.
    detail={}
    for lang,url in DETAIL.items():
        b=acquire(url); bodies[url]=b
        root,title=html_identity(b,url,lang,"Connection Grants" if lang=="en" else "Subventions Connexion")
        section_word="compet" if lang=="en" else "concour"
        if not root.find(lambda n:n.tag=="h2" and section_word in norm(n.text()).lower()): raise ValueError(f"SSHRC {lang} grant detail page lacks competitions section")
        if detail_deadlines(root,year,expected)!=expected: raise ValueError("SSHRC bilingual details do not publish current competition deadline fields")
        detail[lang]={"title":title,"url":url,"language":lang,"publishedDeadlines":expected}
    pages={}
    for lang,url in (("en",comp_en),("fr",comp_fr)):
        if not url.startswith(BASE+"/"): raise ValueError("SSHRC competition link is not on official host")
        b=acquire(url); bodies[url]=b
        pages[lang]=parse_competition(b,url,lang,expected)
    comps=[]; first_deadline=eligible[0]["deadline"]
    for c in year_calls:
        comps.append({"competitionTitle":c.get("title",{}).get("en"),"competitionTitleFr":c.get("title",{}).get("fr"),"deadline":c["deadline"],"status":"open" if c["deadline"]==first_deadline else "upcoming","statusBasis":"SSHRC official searchTool.js rule and publisher-linked order","competitionUrlEn":comp_en,"competitionUrlFr":comp_fr})
    record={"id":"sshrc-connection-grants","title":item["title"]["en"],"titleFr":item["title"]["fr"],"type":item.get("type",{}).get("en"),"typeFr":item.get("type",{}).get("fr"),"amount":item.get("amount"),"duration":item.get("duration"),"details":detail,"competitions":comps}
    return {"schemaVersion":1,"collection":COLLECTION,"observedAt":observed.isoformat().replace("+00:00","Z"),"scope":{"issuer":"Social Sciences and Humanities Research Council","series":"Connection Grants","languages":["en","fr"],"coverage":"one bounded program series; publisher-native future competition set"},"indexes":{k:{"url":v,"canonicalChecked":True} for k,v in INDEXES.items()},"records":[record],"coverage":{"programRecords":1,"futureCompetitions":len(comps),"bilingualDetails":len(detail),"bilingualCompetitionPages":len(pages),"complete":True}}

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
    expected=collect(packet["observedAt"],replay)
    if receipts or expected!={k:v for k,v in packet.items() if k!="sources"}: raise ValueError("Manifest differs from replayed publisher evidence")
    return {"collection":COLLECTION,"manifestSha256":digest,"coverage":packet["coverage"],"sourcesVerified":len(packet["sources"])}

def main():
    p=argparse.ArgumentParser(description=__doc__); g=p.add_mutually_exclusive_group(required=True); g.add_argument("--output",type=Path); g.add_argument("--verify-archive",type=Path); a=p.parse_args()
    try: print(json.dumps(verify_archive(a.verify_archive) if a.verify_archive else archive_inventory(a.output,None,collect,fetch)))
    except (OSError,ValueError,KeyError,TypeError,subprocess.TimeoutExpired) as e: p.error(str(e))
if __name__=="__main__": main()
