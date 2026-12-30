import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Скачивает уменьшенные копии (500 px) по спискам из lists.json. Возобновляемо; один запрос за раз."""
import json, os, re, sys, time, random, hashlib, requests, thumbs
CAP = 140
BAD = re.compile(r"(map|plan\b|plano|carte|karte|drawing|diagram|sketch|engraving|lithograph|gravure|stamp|banknote|model of|maquette|logo|flag)", re.I)
S = requests.Session(); S.headers["User-Agent"] = "AngkorGuide/0.1 (https://github.com/lbiryukov/angkor) python-requests"
lists = json.load(open("lists.json", encoding="utf-8"))
idx = json.load(open("index.json", encoding="utf-8")) if os.path.exists("index.json") else {}
by = {}
for k, titles in lists.items():
    if k.startswith("_"): continue
    by.setdefault(k.split("|")[0], []).extend(titles)
n_new = 0; t0 = time.time()
for tid, titles in by.items():
    titles = sorted(set(t for t in titles if t.lower().endswith((".jpg", ".jpeg")) and not BAD.search(t)))
    random.Random(7).shuffle(titles)
    os.makedirs("data/" + tid, exist_ok=True)
    have = sum(1 for v in idx.values() if v["temple"] == tid)
    for t in titles:
        if have >= CAP: break
        fn = "data/%s/%s.jpg" % (tid, hashlib.md5(t.encode("utf-8")).hexdigest()[:12])
        if fn in idx: continue
        for attempt in range(4):
            try:
                r = S.get(thumbs.thumb_url(t), timeout=40)
            except requests.exceptions.ProxyError as e:
                print("PROXY BLOCK", str(e)[:120]); json.dump(idx, open("index.json", "w", encoding="utf-8"), ensure_ascii=False); sys.exit(2)
            except requests.RequestException:
                time.sleep(5); continue
            if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"):
                open(fn, "wb").write(r.content); idx[fn] = {"temple": tid, "title": t}; have += 1; n_new += 1; break
            if r.status_code == 429:
                time.sleep(float(r.headers.get("retry-after", "10") or 10) + 2); continue
            break
        time.sleep(0.12)
        if n_new % 100 == 0: json.dump(idx, open("index.json", "w", encoding="utf-8"), ensure_ascii=False)
    print("%-18s %3d  (%.0fs)" % (tid, have, time.time() - t0), flush=True)
json.dump(idx, open("index.json", "w", encoding="utf-8"), ensure_ascii=False)
print("total", len(idx), "new", n_new)
