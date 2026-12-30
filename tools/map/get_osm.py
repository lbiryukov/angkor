import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Скачивает данные OSM прямоугольниками через api.openstreetmap.org (map?bbox). Возобновляемо, один запрос за раз."""
import os, sys, time, requests
S = requests.Session(); S.headers["User-Agent"] = "AngkorGuide/0.1 (https://github.com/lbiryukov/angkor) python-requests"
RECTS = [  # (lon0, lat0, lon1, lat1, шаг)
 (103.820, 13.395, 103.970, 13.485, 0.03),   # ядро парка
 (103.760, 13.415, 103.820, 13.455, 0.03),   # Западный барай
 (103.840, 13.335, 103.880, 13.395, 0.02),   # Сием-Рип — Ангкор-Ват
 (103.880, 13.320, 104.000, 13.380, 0.03),   # NR6 и Ролуос
 (103.930, 13.485, 103.990, 13.615, 0.03),   # дорога к Бантей Срею
 (103.970, 13.395, 104.030, 13.485, 0.03),   # Бантей Самре, Пном Бок, Чау Срей Вибол
 (103.960, 13.615, 104.030, 13.700, 0.035),  # Кбал Спеан
 (103.800, 13.275, 103.880, 13.335, 0.04),   # Пном Кром и дорога к нему
]
def cells():
    for lon0, lat0, lon1, lat1, st in RECTS:
        x = lon0
        while x < lon1 - 1e-9:
            y = lat0
            while y < lat1 - 1e-9:
                yield (round(x, 4), round(y, 4), round(min(x + st, lon1), 4), round(min(y + st, lat1), 4))
                y += st
            x += st
def fetch(b, depth=0):
    fn = "tiles/%.4f_%.4f_%.4f_%.4f.osm" % b
    if os.path.exists(fn): return 0
    for attempt in range(5):
        time.sleep(1.0)
        try:
            r = S.get("https://api.openstreetmap.org/api/0.6/map", params={"bbox": "%.4f,%.4f,%.4f,%.4f" % b}, timeout=120)
        except requests.exceptions.ProxyError as e:
            print("PROXY", str(e)[:100]); sys.exit(2)
        except requests.RequestException as e:
            time.sleep(5); continue
        if r.status_code == 200:
            open(fn, "wb").write(r.content); print("ok %s %d KB" % (fn, len(r.content) // 1024), flush=True); return 1
        if r.status_code == 400 and depth < 3:   # слишком много узлов: делим на четыре
            x0, y0, x1, y1 = b; xm, ym = round((x0 + x1) / 2, 4), round((y0 + y1) / 2, 4)
            open(fn, "wb").write(b"<osm/>")
            return sum(fetch(q, depth + 1) for q in [(x0, y0, xm, ym), (xm, y0, x1, ym), (x0, ym, xm, y1), (xm, ym, x1, y1)])
        if r.status_code in (429, 509): time.sleep(30 + 30 * attempt); continue
        print("HTTP", r.status_code, r.text[:100]); time.sleep(5)
    print("FAILED", b); return 0
n = sum(fetch(c) for c in cells())
print("done, new tiles:", n)
