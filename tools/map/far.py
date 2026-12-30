import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Дальние места за краем карты (Бенг Меалеа, Пном Кулен, Кох Кер): дороги, тропы и вода вокруг них.
Качает плитки OSM в far/ (один запрос за раз, готовые не трогает), пишет far.json и кладёт его в mapdata.js под ключом far.
build_map.py берёт far.json сам, так что порядок запуска не важен. Нужны они только 3D-слою: на плоском плане этих мест нет."""
import collections, glob, json, math, os, sys, time, xml.etree.ElementTree as ET, requests
LON0, LAT0 = 103.8590, 13.4412; KX, KY = 108270.83, 110574.0
AREAS = {  # место: плитки (lon0, lat0, lon1, lat1)
 "beng-mealea": [(104.225, 13.465, 104.250, 13.485)],
 "phnom-kulen": [(104.095, 13.555, 104.115, 13.575), (104.115, 13.555, 104.135, 13.575), (104.095, 13.575, 104.115, 13.595)],
 "koh-ker": [(104.520, 13.740, 104.545, 13.760), (104.545, 13.740, 104.570, 13.760), (104.520, 13.760, 104.545, 13.780), (104.545, 13.760, 104.570, 13.780), (104.520, 13.780, 104.545, 13.800), (104.545, 13.780, 104.570, 13.800)],
}
S = requests.Session(); S.headers["User-Agent"] = "AngkorGuide/0.1 (https://github.com/lbiryukov/angkor) python-requests"
def tile(b):
    fn = "far/%.4f_%.4f_%.4f_%.4f.osm" % b; os.makedirs("far", exist_ok=True)
    for k in range(5):
        if os.path.exists(fn): return fn
        time.sleep(1.0); r = S.get("https://api.openstreetmap.org/api/0.6/map", params={"bbox": "%.4f,%.4f,%.4f,%.4f" % b}, timeout=120)
        if r.status_code == 200: open(fn, "wb").write(r.content); print("плитка", fn, len(r.content) // 1024, "КБ")
        elif r.status_code in (429, 509): time.sleep(float(r.headers.get("retry-after", 30)))
        else: sys.exit("OSM ответил %d: %s" % (r.status_code, r.text[:100]))
    sys.exit("OSM не отвечает")
def dp(p, tol):                       # Дуглас — Пекер
    if len(p) < 3: return p
    (ax, ay), (bx, by) = p[0], p[-1]; L = math.hypot(bx - ax, by - ay)
    d = [abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / L if L > 1e-6 else math.hypot(x - ax, y - ay) for x, y in p[1:-1]]
    i = max(range(len(d)), key=d.__getitem__); return [p[0], p[-1]] if d[i] <= tol else dp(p[:i + 2], tol)[:-1] + dp(p[i + 1:], tol)
def enc(p):
    o = []; a = b = 0
    for x, y in p: x, y = round(x), round(y); o += [x - a, y - b]; a, b = x, y
    return o
def pieces(p, box):                   # куски линии внутри прямоугольника
    out = [[]]
    for x, y in p:
        if box[0] < x < box[2] and box[1] < y < box[3]: out[-1].append((x, y))
        elif out[-1]: out.append([])
    return [q for q in out if len(q) > 1]
L = collections.OrderedDict((k, []) for k in ("water", "wline", "rb", "rc", "rd")); seen = set()
for place, tiles in AREAS.items():
    nodes = {}; ways = {}
    for b in tiles:
        r = ET.parse(tile(b)).getroot()
        for n in r.iter("node"): nodes[n.get("id")] = ((float(n.get("lon")) - LON0) * KX, (float(n.get("lat")) - LAT0) * KY)
        for w in r.iter("way"): ways[w.get("id")] = ([x.get("ref") for x in w.iter("nd")], {t.get("k"): t.get("v") for t in w.iter("tag")})
    x0 = (min(b[0] for b in tiles) - LON0) * KX; x1 = (max(b[2] for b in tiles) - LON0) * KX; y0 = (min(b[1] for b in tiles) - LAT0) * KY; y1 = (max(b[3] for b in tiles) - LAT0) * KY; box = (x0, y0, x1, y1); cnt = collections.Counter()
    for wid, (nd, t) in ways.items():
        p = [nodes[n] for n in nd if n in nodes]
        if len(p) < 2 or wid in seen: continue
        seen.add(wid); hw = t.get("highway"); ring = nd[0] == nd[-1] and len(p) > 3
        if ring and t.get("natural") == "water": L["water"].append([enc(dp(p[:len(p) // 2 + 1], 2)[:-1] + dp(p[len(p) // 2:], 2))]); cnt["water"] += 1; continue
        k, tol = ("rb", 4) if hw in ("primary", "secondary", "tertiary", "unclassified") else ("rc", 4) if hw in ("residential", "service", "track", "living_street") else ("rd", 1.5) if hw in ("footway", "path", "steps", "pedestrian") else ("wline", 2) if t.get("waterway") in ("river", "stream", "canal") else (None, 0)
        if not k: continue
        for q in pieces(p, box):
            if sum(math.dist(q[i], q[i + 1]) for i in range(len(q) - 1)) > (12 if k != "rd" else 6): L[k].append(enc(dp(q, tol))); cnt[k] += 1
    print(place, dict(cnt))
js = json.dumps(L, separators=(",", ":")); open("far.json", "w").write(js); print("far.json", len(js) // 1024, "КБ")
f = "../../mapdata.js"; s = open(f, encoding="utf-8").read(); j = json.loads(s[s.index("{"):s.rindex("}") + 1]); j["far"] = L
open(f, "w", encoding="utf-8").write("window.ANGKOR_MAP=" + json.dumps(j, separators=(",", ":"), ensure_ascii=False) + ";\n")
