import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
__doc__ = """Каталог снимков Ангкора на Wikimedia Commons: обходит категории вглубь и записывает размер, автора, лицензию, описание и координаты.
python3 catalog.py [категория …]   # → cat/cats.json и cat/files.json; прерванный обход продолжается с того же места, названные категории идут первыми
Один запрос за раз; при ответе 429 ждём, сколько просит Retry-After (это делает wm.py)."""
import html, json, re, sys, time
sys.path.insert(0, "../train")
import wm   # он переходит в свою папку, поэтому возвращаемся
_os.chdir(_os.path.dirname(_os.path.abspath(__file__)))
# корни обхода; порядок важен: сначала сами места, потом общие категории
ROOTS = ["Ta Som", "Neak Pean", "Preah Khan", "Banteay Kdei", "Ta Prohm", "Ta Keo", "Thommanon", "Chao Say Tevoda", "Srah Srang", "Prasat Kravan", "Phnom Bakheng", "Baksei Chamkrong",
         "Eastern Mebon", "Pre Rup", "Banteay Srei", "Banteay Samré", "Bakong", "Preah Ko", "Lolei", "Bayon", "Baphuon", "Phimeanakas", "Terrace of the Elephants", "Terrace of the Leper King",
         "South gate of Angkor Thom", "Angkor Thom", "Angkor Wat", "Beng Mealea", "Koh Ker", "Kbal Spean", "Phnom Kulen", "Phnom Krom", "Phnom Bok", "Wat Athvea", "Angkor National Museum",
         "West Baray", "West Mebon", "Roluos", "Angkor"]
SKIP = re.compile(r"(maps? of|plans? of|people|tourist|visitor|videos?|audio|stamps|coins|banknotes|flags?|replica|model of|models of|miniature|museum guimet|in art|paintings?|drawings?|engravings?|books?|texts?|inscriptions? sanscrites|film|logo|hotels?|restaurants?|airport|festival|marathon|politic|soldier|war |wedding|births|deaths|history of siem reap|fauna|flora|birds|insects|butterfl|monkeys|dogs|cats of|elephants in|\bby year\b)", re.I)
FILTER = "License|LicenseShortName|LicenseUrl|Artist|ImageDescription|GPSLatitude|GPSLongitude|DateTimeOriginal|Credit|Assessments|Attribution|Restrictions"
_os.makedirs("cat", exist_ok=True)
load = lambda f, d: json.load(open(f, encoding="utf-8")) if _os.path.exists(f) else d
cats, files = load("cat/cats.json", {}), load("cat/files.json", {})
def save():
    for f, d in (("cat/cats.json", cats), ("cat/files.json", files)): json.dump(d, open(f + ".tmp", "w", encoding="utf-8"), ensure_ascii=False); _os.replace(f + ".tmp", f)
def plain(s): return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()
def note(p, cat):
    ii = (p.get("imageinfo") or [None])[0]; f = files.setdefault(p["title"], {"c": []})
    if cat not in f["c"]: f["c"].append(cat)
    if not ii: return
    x = {k: v.get("value") for k, v in (ii.get("extmetadata") or {}).items()}
    f.update(w=ii.get("width"), h=ii.get("height"), mime=ii.get("mime"), user=ii.get("user"), lic=x.get("LicenseShortName"), licu=x.get("LicenseUrl"), by=plain(x.get("Artist"))[:200], d=plain(x.get("ImageDescription"))[:600], t=plain(x.get("DateTimeOriginal"))[:40])
    if x.get("GPSLatitude"): f["ll"] = [x["GPSLatitude"], x["GPSLongitude"]]
    for k, n in (("Assessments", "q"), ("Attribution", "attr"), ("Restrictions", "restr")):
        if x.get(k): f[n] = plain(x[k])[:200]
def walk(cat):
    """Файлы и подкатегории одной категории: обычно один-два запроса."""
    subs, cont = [], {}
    while True:
        j = wm.api(action="query", generator="categorymembers", gcmtitle="Category:" + cat, gcmtype="file|subcat", gcmlimit=500, prop="imageinfo", iiprop="size|mime|user|extmetadata", iiextmetadatafilter=FILTER, iiextmetadatalanguage="en", **cont)
        if j is None: return None
        for p in (j.get("query") or {}).get("pages", []):
            if p.get("ns") == 14: subs.append(p["title"][9:])
            elif p.get("ns") == 6: note(p, cat)
        cont = j.get("continue") or {}
        if not cont: return sorted(set(subs))
if __name__ == "__main__":
    t0, queue, seen = time.time(), [(c, 0) for c in sys.argv[1:] + ROOTS], set()
    while queue:
        cat, depth = queue.pop(0)
        if cat in seen: continue
        seen.add(cat)
        if cat not in cats:
            subs = walk(cat)
            if subs is None: print("НЕ ОТВЕТИЛ", cat, flush=True); continue
            cats[cat] = subs; save(); print("%5.0f с  %-60s файлов %5d, подкатегорий %d, в очереди %d" % (time.time() - t0, cat[:60], len(files), len(subs), len(queue)), flush=True)
        if depth < 6: queue += [(s, depth + 1) for s in cats[cat] if s not in seen and not SKIP.search(s)]
    print("готово: категорий %d, файлов %d" % (len(cats), len(files)))
