"""Check editorial evidence against pinned Wikipedia article revisions."""
import csv
import json
import re
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from datetime import datetime, timezone
import time
import argparse

from lxml import html

root = Path(__file__).resolve().parent
wiki = "https://en.wikipedia.org"
headers = {"User-Agent": "AJNAEditorial/1.0 (https://github.com/lironsheli1232-lgtm/Did-you-know-app; source verification)"}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--cache-only",action="store_true")
    parser.add_argument("--prior-requests",type=int,default=0)
    args = parser.parse_args()
    rows = list(csv.reader((root / "facts.tsv").open(encoding="utf-8"),delimiter="\t"))
    cache = json.loads(args.cache.read_text()) if args.cache.exists() else {}
    requests = 0
    def get(url):
        nonlocal requests
        requests += 1
        with urlopen(Request(url, headers=headers), timeout=18) as response:
            return response.read()
    titles = [r[1] for r in rows if r[1] not in cache] if not args.cache_only else []
    for offset in range(0,len(titles),20):
        params = dict(action="query",prop="extracts|info|pageprops",inprop="url",exintro=1,explaintext=1,
                      exlimit="max",redirects=1,format="json",formatversion=2,titles="|".join(titles[offset:offset+20]))
        data = json.loads(get(wiki+"/w/api.php?"+urlencode(params))).get("query",{})
        aliases = {r["from"]:r["to"] for r in data.get("normalized",[])+data.get("redirects",[])}
        pages = {p["title"]:p for p in data.get("pages",[])}
        for title in titles[offset:offset+20]:
            target = title
            for _ in range(4):
                if target not in aliases: break
                target=aliases[target]
            if p := pages.get(target):
                if p.get("extract") and p.get("lastrevid") and "disambiguation" not in p.get("pageprops",{}):
                    cache[title]=[target,p["lastrevid"],p["extract"],False]
        time.sleep(.45)
    accepted, rejected = [], []
    for group,topic,title,body,needle in rows:
        name,revision,text,full=cache.get(topic,(topic,None,"",False))
        if not args.cache_only and not re.search(needle,text,re.I) and not full:
            try:
                raw=get(wiki+"/wiki/"+quote(topic.replace(" ","_"),safe="()_'"))
                doc=html.fromstring(raw)
                if match:=re.search(rb'"wgRevisionId":(\d+)',raw):
                    revision=int(match[1])
                for noise in doc.xpath("//style|//script|//sup"):
                    noise.drop_tree()
                content=doc.xpath('//*[@id="mw-content-text"]') or doc.xpath("//article")
                if content and revision:
                    text=" ".join(t.text_content() for t in content)
                    cache[topic]=[name,revision,text,True]
            except HTTPError as error:
                if error.code == 429:
                    time.sleep(min(int(error.headers.get("Retry-After","5") or "5"),20))
            except (OSError,ValueError):
                pass
            time.sleep(.5)
        text=" ".join(text.split())
        found=re.search(needle,text,re.I)
        if not revision or not found:
            rejected.append([topic,"evidence-anchor-not-found"])
            continue
        excerpt=text[max(0,found.start()-85):min(len(text),found.end()+130)]
        accepted.append(dict(topic=topic,category=group,title=title,fact=body,
             sources=[wiki+"/w/index.php?oldid="+str(revision)],
             evidence=dict(sourceRevision=revision,anchor=found.group(),title=name,excerpt=excerpt,
                           checkedOn=datetime.now(timezone.utc).date().isoformat())))
    args.cache.write_text(json.dumps(cache,ensure_ascii=False))
    (root / "verified-facts.json").write_text(json.dumps(accepted,ensure_ascii=False,indent=2)+"\n")
    report=dict(sourceRequests=args.prior_requests+requests,checked=len(rows),eligible=len(accepted),rejected=rejected,
                checkedAt=datetime.now(timezone.utc).isoformat())
    (root / "source-check.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")
    print(json.dumps(report,ensure_ascii=False))


if __name__ == "__main__":
    main()
