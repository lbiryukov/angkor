import os as _os; HERE = _os.getcwd(); _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
__doc__ = """Отбор снимков для карточек.
python3 pick.py thumbs [список.json …]        # миниатюры 330 px → data/thumbs/; без списков — весь каталог cat/files.json
python3 pick.py find лист.jpg "регулярка" [сколько пропустить]   # поиск по названиям, описаниям и категориям каталога: список и лист на 48 снимков
python3 pick.py sheet лист.jpg "File 1.jpg" … # контактный лист с номерами: посмотреть снимки рядом
Что выбрано, записано в picks.json, правила отбора — в BRIEF.md."""
import hashlib, json, re, sys, time
sys.path.insert(0, _os.path.abspath("../train"))
import requests, wm, thumbs as T   # оба переходят в свою папку, поэтому возвращаемся
_os.chdir(_os.path.dirname(_os.path.abspath(__file__)))
name = lambda t: t[5:] if t.startswith("File:") else t
path = lambda t, d="thumbs": "data/%s/%s.jpg" % (d, hashlib.md5(name(t).encode("utf-8")).hexdigest()[:12])
BAD = re.compile(r"(\bmaps?\b|\bplan\b|plano|\bcarte\b|\bkarte\b|drawing|diagram|sketch|engraving|lithograph|gravure|stamp|banknote|model of|maquette|logo|\bflag\b|\.(svg|png|gif|tiff?|pdf|webm|ogv|ogg|djvu|stl)$)", re.I)
def get(t, w, out):
    """Уменьшенная копия шириной w; если снимок сам уже, берём следующий размер вниз. False — не отдали."""
    for q in [w] + [x for x in (1920, 1280, 960, 500, 330, 250) if x < w]:   # других ширин Commons не отдаёт
        for i in range(8):
            try: r = wm.S.get(T.thumb_url("File:" + name(t), q), timeout=40)
            except requests.exceptions.ProxyError as e:
                if re.search(r"failed: (403|407)", str(e)): raise SystemExit("сеть не пускает: " + str(e)[-160:])   # запрет: повторять незачем
                time.sleep(20); continue                                                                          # прокси занят или обрыв: подождать и повторить
            except requests.RequestException: time.sleep(5); continue
            if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"): open(out, "wb").write(r.content); return True
            if r.status_code != 429: break
            ra = r.headers.get("retry-after", ""); time.sleep((float(ra) if ra.replace(".", "", 1).isdigit() else 20) + 1)
        time.sleep(0.2)
    return False
def thumbs(lists):
    _os.makedirs("data/thumbs", exist_ok=True); L = []
    for f in lists or ["cat/files.json"]: L += list(json.load(open(f, encoding="utf-8")))
    L = [t for t in dict.fromkeys(map(name, L)) if not BAD.search(t) and not _os.path.exists(path(t))]; bad = []; t0 = time.time(); print("скачать", len(L), flush=True)
    for i, t in enumerate(L):
        if not get(t, 330, path(t)): bad.append(t)
        time.sleep(0.12)
        if i % 200 == 199: print("%d из %d, %.0f с, не отдали %d" % (i + 1, len(L), time.time() - t0, len(bad)), flush=True)
    print("готово, %.0f с; не отдали %d: %s" % (time.time() - t0, len(bad), bad[:20]))
def sheet(out, titles, cols=6, cell=250, labels=None):
    """Контактный лист: снимки целиком в клетках, под каждым номер."""
    from PIL import Image, ImageDraw, ImageFont
    font = ImageFont.load_default(18); rows = -(-len(titles) // cols); S = Image.new("RGB", (cols * cell, rows * (cell - 20)), "white"); d = ImageDraw.Draw(S)
    for i, t in enumerate(titles):
        x, y = i % cols * cell, i // cols * (cell - 20)
        try: im = Image.open(path(t)).convert("RGB")
        except OSError: d.text((x + 6, y + 6), "нет файла", fill="red", font=font); continue
        im.thumbnail((cell - 6, cell - 26)); S.paste(im, (x + (cell - im.width) // 2, y + 2)); s = str(labels[i] if labels else i + 1); w = d.textlength(s, font=font); d.rectangle((x + 3, y + 2, x + 11 + w, y + 24), fill="black"); d.text((x + 7, y + 2), s, fill="yellow", font=font)
    S.save(out, quality=82); return S.size
def find(out, rx, skip=0, n=48):
    """Подходящие по лицензии и размеру снимки каталога: сначала отмеченные на Commons, потом крупные."""
    from build import LICENSES
    r = re.compile(rx, re.I); L = [(t, f) for t, f in ((name(t), f) for t, f in json.load(open("cat/files.json", encoding="utf-8")).items()) if f.get("w") and max(f["w"], f["h"]) >= 1000 and LICENSES.match(f.get("lic") or "") and not BAD.search(t) and r.search(" | ".join([t, f.get("d", ""), *f["c"]]))]
    L.sort(key=lambda x: (not x[1].get("q"), -x[1]["w"] * x[1]["h"])); print("подходит", len(L)); L = L[skip:skip + n]
    for i, (t, f) in enumerate(L):
        if not _os.path.exists(path(t)): _os.makedirs("data/thumbs", exist_ok=True); get(t, 330, path(t)); time.sleep(0.12)
        print("%d. %s [%dx%d %s] %s {%s}" % (skip + i + 1, t, f["w"], f["h"], (f.get("t") or "")[:10], (f.get("d") or "")[:110], "; ".join(f["c"])[:110]))
    if L: print(sheet(out, [t for t, _ in L], cols=8, labels=range(skip + 1, skip + len(L) + 1)))
if __name__ == "__main__":
    a = sys.argv[1:]; a[1:2] = [_os.path.join(HERE, a[1])] if a[:1] != ["thumbs"] and len(a) > 1 else a[1:2]   # лист кладём туда, откуда запустили
    if a[:1] == ["thumbs"]: thumbs(a[1:])
    elif a[:1] == ["find"] and len(a) > 2: find(a[1], a[2], int(a[3]) if len(a) > 3 else 0)
    elif a[:1] == ["sheet"] and len(a) > 2: print(sheet(a[1], a[2:]))
    else: print(__doc__)
