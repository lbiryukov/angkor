import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
__doc__ = """Фотографии для карточек: picks.json → photos/*.avif и photos.js.
python3 build.py fetch    # авторы и лицензии (credits.json) и снимки 1280 px (data/full/) для нового в picks.json
python3 build.py          # сжать недостающее, убрать лишнее, собрать photos.js, показать, чего не хватает
picks.json: id места → { "" : снимки самого места, "название пункта": снимки пункта }. Снимок — название файла на Commons
или {"f": файл, "c": "подпись", "crop": [x0, y0, x1, y1]} (доли кадра). Лицензии годятся только свободные (LICENSES).
Пункту, который сам отдельное место (Байон в Ангкор-Томе), снимки писать не нужно: возьмутся первые три снимка этого места."""
import hashlib, html, io, json, re, sys, time
from concurrent.futures import ThreadPoolExecutor
SITE, OUT = "../../", "../../photos/"
AREA, SIDE, QUALITY, VERSION = 960 * 640, 1280, 45, 1   # площадь кадра, длинная сторона не больше, качество AVIF; поменял — увеличь VERSION: у файлов сменятся имена
LICENSES = re.compile(r"^(CC0|CC[ -]BY([ -]SA)?[ -]\d|CC[ -]SA[ -]\d|Public domain|No restrictions|PDM)", re.I)
FILTER = "LicenseShortName|LicenseUrl|Artist|DateTimeOriginal|Attribution|Restrictions"
load = lambda f, d=None: json.load(open(f, encoding="utf-8")) if _os.path.exists(f) else d
def dump(f, d, **k): json.dump(d, open(f + ".tmp", "w", encoding="utf-8"), ensure_ascii=False, **k); _os.replace(f + ".tmp", f)
def plain(s): return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s or ""))).strip()
item = lambda x: x if isinstance(x, dict) else {"f": x}
full = lambda t, big="": "data/full/%s%s.jpg" % (hashlib.md5(t.encode("utf-8")).hexdigest()[:12], big)
def source(x):
    """Скачанный снимок: для обрезанного кадра — крупная копия, если она понадобилась."""
    b = full(x["f"], "-big"); return b if x.get("crop") and _os.path.exists(b) else full(x["f"])
key = lambda x: hashlib.md5(json.dumps([x["f"], x.get("crop"), VERSION], ensure_ascii=False).encode("utf-8")).hexdigest()[:10]
def used():
    P = load("picks.json", {}); return P, [item(x) for v in P.values() for L in v.values() for x in L]

NOISE = [(r"^this photo was taken by (.+?)\s*\.(\s.*)?$", r"\1"), (r"^no machine-readable author provided\. (.+?) assumed.*$", r"\1"), (r"^the original uploader was ", ""), (r"^original artist unknown photograph:? ", ""), (r" or alternatively ©.*$", ""),
         (r"^(photo(graph)?s?( taken)? by:?|photo:|attribution:|©|\(c\)|fot[oó]:|user:|участник:|benutzer:|utilisateur:|usuario:|wikipedysta:)\s*", ""), (r"\s*\(\s*(talk|обсуждение|discuss|diskussion|thảo luận)[^)]*\).*$", ""), (r"\s*(/|,|via|from) Wikimedia Commons$", ""), (r"\s+([,.;])", r"\1")]   # что авторы и шаблоны Commons пишут вокруг имени
def credit(m):
    """Запись credits.json из ответа Commons: автор так, как он сам просит, лицензия, год съёмки."""
    by = m.get("attr") or m.get("by") or m.get("user") or ""
    for a, b in NOISE: by = re.sub(a, b, by, flags=re.I)
    by = by.strip(" .,;")
    y = re.search(r"\b(18[6-9]\d|19\d\d|20[0-3]\d)\b", m.get("t") or ""); u = m.get("licu") or ""
    return {"by": by[:90] or m.get("user", ""), "user": m.get("user", ""), "lic": m.get("lic") or "", "licu": u.replace("http://", "https://"), "year": int(y.group(1)) if y else 0, **({"restr": m["restr"]} if m.get("restr") else {})}
def fetch():
    sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__))); import pick   # он же приносит вежливый клиент wm.py
    _os.makedirs("data/full", exist_ok=True); _, U = used(); C = load("credits.json", {}); cat = {pick.name(k): v for k, v in load("cat/files.json", {}).items()}; T = list(dict.fromkeys(x["f"] for x in U)); need = [t for t in T if t not in C]
    for t in need:
        if cat.get(t, {}).get("lic"): C[t] = credit(cat[t])
    need = [t for t in need if t not in C]; print("снимков в picks.json %d, без записи об авторе %d" % (len(T), len(need)), flush=True)
    for i in range(0, len(need), 50):
        j = pick.wm.api(action="query", titles="|".join("File:" + t for t in need[i:i + 50]), prop="imageinfo", iiprop="user|extmetadata", iiextmetadatafilter=FILTER, iiextmetadatalanguage="en") or {}; back = {n["to"]: n["from"] for n in j.get("query", {}).get("normalized", [])}
        for p in j.get("query", {}).get("pages", []):
            ii = (p.get("imageinfo") or [None])[0]; t = pick.name(back.get(p["title"], p["title"]))
            if not ii: print("  НЕТ НА COMMONS:", t); continue
            x = {k: v.get("value") for k, v in (ii.get("extmetadata") or {}).items()}
            C[t] = credit({"user": ii.get("user"), "lic": x.get("LicenseShortName"), "licu": x.get("LicenseUrl"), "by": plain(x.get("Artist"))[:200], "attr": plain(x.get("Attribution"))[:200], "t": plain(x.get("DateTimeOriginal")), "restr": plain(x.get("Restrictions"))[:200]})
    C = {t: C[t] for t in sorted(C) if t in set(T)}; dump("credits.json", C, indent=0)
    L = [t for t in T if not _os.path.exists(full(t))]; bad = []; t0 = time.time(); print("скачать снимков", len(L), flush=True)
    for i, t in enumerate(L):
        if not pick.get(t, 1280, full(t)): bad.append(t)
        time.sleep(0.15)
        if i % 100 == 99: print("%d из %d, %.0f с" % (i + 1, len(L), time.time() - t0), flush=True)
    from PIL import Image
    big = {}                                # после обрезки от 1280 px может остаться мало: тогда берём копию шире
    for x in U:
        if not x.get("crop") or not _os.path.exists(full(x["f"])): continue
        w, h = Image.open(full(x["f"])).size; a, b, c, d = x["crop"]; need = w * (AREA / ((c - a) * w * (d - b) * h)) ** 0.5
        if need > w * 1.1: big[x["f"]] = max(big.get(x["f"], 0), 1920 if need <= 2000 else 3840)
    L = [t for t in big if not _os.path.exists(full(t, "-big"))]; print("для обрезки нужны крупнее", len(big), "скачать", len(L), flush=True)
    for t in L:
        if not pick.get(t, big[t], full(t, "-big")): bad.append(t)
        time.sleep(0.15)
    print("готово; не отдали:", bad)

def srgb(im):
    """Цвета в обычном sRGB: снимки в Adobe RGB и Display P3 без своего профиля выглядели бы блёклыми. Сам профиль дальше не нужен."""
    from PIL import ImageCms
    p = im.info.pop("icc_profile", None); im = im.convert("RGB")
    if p:
        try: im = ImageCms.profileToProfile(im, ImageCms.ImageCmsProfile(io.BytesIO(p)), ImageCms.createProfile("sRGB"))
        except (ImageCms.PyCMSError, OSError) as e: print("  профиль цвета не прочитан:", e)
    im.info.pop("icc_profile", None); return im
def shrink(x):
    """Снимок → photos/<ключ>.avif; возвращает ширину и высоту."""
    from PIL import Image
    out = OUT + key(x) + ".avif"
    if _os.path.exists(out): return Image.open(out).size
    im = srgb(Image.open(source(x))); c = x.get("crop")
    if c: im = im.crop((round(c[0] * im.width), round(c[1] * im.height), round(c[2] * im.width), round(c[3] * im.height)))
    q = min(1, (AREA / im.width / im.height) ** 0.5, SIDE / max(im.size))
    if q < 1: im = im.resize((round(im.width * q), round(im.height * q)), Image.LANCZOS)
    b = io.BytesIO(); im.save(b, "AVIF", quality=QUALITY, speed=4); open(out + ".tmp", "wb").write(b.getvalue()); _os.replace(out + ".tmp", out); return im.size
def build():
    P, U = used(); C = load("credits.json", {}); _os.makedirs(OUT, exist_ok=True); js = open(SITE + "data.js", encoding="utf-8").read(); T = json.loads(js[js.index("{"):js.rindex("}") + 1])["temples"]; places = {t["id"]: t for t in T}
    wrong = []; ok = {}
    for x in U:
        c = C.get(x["f"])
        if not c: wrong.append((x["f"], "нет записи в credits.json, запусти fetch"))
        elif not LICENSES.match(c["lic"]): wrong.append((x["f"], "лицензия " + (c["lic"] or "не указана")))
        elif "person" in c.get("restr", "").lower(): wrong.append((x["f"], "ограничение: " + c["restr"]))
        elif not _os.path.exists(OUT + key(x) + ".avif") and not _os.path.exists(full(x["f"])): wrong.append((x["f"], "снимок не скачан, запусти fetch"))
        else: ok[key(x)] = x
    with ThreadPoolExecutor(_os.cpu_count() or 2) as ex: size = dict(zip(ok, ex.map(shrink, ok.values())))
    for f in _os.listdir(OUT):
        if f.split(".")[0] not in ok: _os.remove(OUT + f)
    by, lic, p, t = [], [], {}, {}; at = lambda L, v: L.index(v) if v in L else (L.append(v), len(L) - 1)[1]
    for i, v in P.items():
        if i not in places: print("  СНИМКИ НЕ ЛЕГЛИ: нет места", i); continue
        names = {""} | {q["t"] for q in places[i]["pts"]}
        for n, L in v.items():
            if n not in names: print("  СНИМКИ НЕ ЛЕГЛИ: в %s нет пункта «%s»" % (i, n)); continue
            K = [key(x) for x in map(item, L) if key(x) in ok]
            if K: t.setdefault(i, {})[n] = K
            for x in map(item, L):
                if key(x) not in ok or key(x) in p: continue
                c = C[x["f"]]; w, h = size[key(x)]; r = [w, h, at(by, c["by"]), at(lic, [c["lic"], c["licu"]]), c["year"], x["f"]]; note = [s for s in (x.get("c"), "Кадр обрезан." if x.get("crop") else None) if s]
                if note: r.append(" ".join(note))
                p[key(x)] = r
    for q in T:                             # пункт, который сам отдельное место (поле o), показывает снимки этого места
        for z in q["pts"]:
            if z.get("o") and z["t"] not in t.get(q["id"], {}) and t.get(z["o"], {}).get(""): t.setdefault(q["id"], {})[z["t"]] = t[z["o"]][""][:3]
    mb = sum(_os.path.getsize(OUT + k + ".avif") for k in p) / 1e6; O = {"dir": "photos/", "mb": round(mb), "by": by, "lic": lic, "p": p, "t": t}
    s = "/* Фотографии с Wikimedia Commons: кто снял, лицензия, что к чему относится. Файл собран скриптом tools/photos/build.py. */\nwindow.ANGKOR_PHOTOS = " + json.dumps(O, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c") + ";\n"; open(SITE + "photos.js", "w", encoding="utf-8").write(s)
    n = [len(t.get(q["id"], {}).get("", [])) for q in T]; m = [len(t.get(q["id"], {}).get(z["t"], [])) for q in T for z in q["pts"]]; dist = lambda a: ", ".join("%d фото — %d" % (k, a.count(k)) for k in sorted(set(a), reverse=True))
    print("снимков %d, %.1f МБ, авторов %d; photos.js %d КБ\nмест %d: %s\nпунктов %d: %s" % (len(p), mb, len(by), len(s.encode("utf-8")) // 1024, len(n), dist(n), len(m), dist(m)))
    for w in wrong: print("  НЕ ГОДИТСЯ:", *w)
    if "-v" in sys.argv:
        for q in T:
            if not t.get(q["id"], {}).get(""): print("  без фото место", q["id"])
            for z in q["pts"]:
                if len(t.get(q["id"], {}).get(z["t"], [])) < 2: print("  %d фото: %s — %s" % (len(t.get(q["id"], {}).get(z["t"], [])), q["id"], z["t"]))
if __name__ == "__main__":
    if sys.argv[1:2] == ["fetch"]: fetch()
    elif not sys.argv[1:] or sys.argv[1:] == ["-v"]: build()
    else: print(__doc__)
