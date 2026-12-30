import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Собирает data.js из исходных данных (base.json), текстов субагентов (out/*.json), важности пунктов (ranks.json) и координат OSM."""
import json, glob, os, re, sys, math
import patches
base = json.load(open("base.json", encoding="utf-8"))
patches.verified(base, "_base")
cent = json.load(open("../map/osm_centroids.json", encoding="utf-8")) if os.path.exists("../map/osm_centroids.json") else {}
spots = json.load(open("spots.json", encoding="utf-8"))
ranks = json.load(open("ranks.json", encoding="utf-8"))
details = json.load(open("../train/details.json", encoding="utf-8"))
objs = {t["id"]: t for t in base["temples"]}
order = [t["id"] for t in base["temples"]]
THOM = {"south-gate", "bayon", "baphuon", "phimeanakas", "elephants", "leper-king"}
for t in objs.values():
    t.setdefault("kind", "temple"); t.setdefault("parent", None)
    if t["id"] in THOM: t["group"] = "thom"; t["parent"] = "angkor-thom"
    if t["id"] in ("bakong", "preah-ko", "lolei"): t["group"] = "roluos"
objs["srah-srang"]["kind"] = "baray"; objs["south-gate"]["kind"] = "gate"; objs["elephants"]["kind"] = "terrace"; objs["leper-king"]["kind"] = "terrace"
REQ = ["id", "name", "latin", "lat", "lon", "group", "s", "m", "l", "pts"]
def words(t):
    return sum(len(p.split()) for x in t.get("l", []) for p in ([x] if isinstance(x, str) else x.get("p", [])))
def place(o):
    """Дописывает пунктам «Что смотреть» место на карте (поле s) из spots.json: метры карты и истинный азимут."""
    m = spots.get(o["id"], {}); left = dict(m.get("p", {})); (x0, y0), rot = m.get("at", [0, 0]), m.get("rot", 0)
    c, s = math.cos(math.radians(rot)), math.sin(math.radians(rot))
    for p in o["pts"]:
        parts = []
        for q in left.pop(p["t"], []):
            opt = q[-1] if isinstance(q[-1], dict) else {}; xy = q[:-1] if opt else q
            d = {"g": [round(v, 1) for i in range(0, len(xy), 2) for v in (x0 + xy[i] * c - xy[i + 1] * s, y0 + xy[i] * s + xy[i + 1] * c)]}
            for k in ("f", "v"):
                if k in opt: d[k] = round(opt[k] - rot) % 360
            if opt.get("a"): d["a"] = 1
            parts.append(d)
        if parts: p["s"] = parts
        else: nowhere.append((o["id"], p["t"]))
    for t in left: print("  МЕСТО НЕ ЛЕГЛО: в %s нет пункта «%s»" % (o["id"], t))
def weigh(o):
    """Важность пункта из ranks.json: поле r — 1 главное, 3 можно пропустить (без поля — стоит посмотреть), поле y — почему можно пропустить."""
    left = dict(ranks.get(o["id"], {}))
    for p in o["pts"]:
        r, why = left.pop(p["t"], (0, ""))
        if r not in (1, 2, 3): unranked.append((o["id"], p["t"])); continue
        if r != 2: p["r"] = r
        if r == 3:
            if not why: print("  ВАЖНОСТЬ БЕЗ ПРИЧИНЫ: %s — %s" % (o["id"], p["t"]))
            p["y"] = why
    for t in left: print("  ВАЖНОСТЬ НЕ ЛЕГЛА: в %s нет пункта «%s»" % (o["id"], t))
report = []; bad = []; nowhere = []; unranked = []
for fn in sorted(glob.glob("out/*.json")):
    try: o = json.load(open(fn, encoding="utf-8"))
    except Exception as e: bad.append((fn, "не парсится: %s" % e)); continue
    miss = [k for k in REQ if k not in o or o[k] in (None, "", [])]
    if miss: bad.append((fn, "нет полей: %s" % miss)); continue
    if not re.fullmatch(r"[a-z0-9-]+", o["id"]): bad.append((fn, "плохой id")); continue
    if not (13.0 < o["lat"] < 14.2 and 103.5 < o["lon"] < 104.8): bad.append((fn, "координаты вне региона")); continue
    old = objs.get(o["id"])
    if old:   # сохраняем то, чего субагент не трогал
        for k in ("tier", "lab"):
            if k in old and k not in o: o[k] = old[k]
    else: order.append(o["id"])
    patches.apply({o["id"]: o})
    unc = [str(x).strip() for x in (o.get("uncertain") or []) if str(x).strip()]
    for k in ("uncertain", "coordSource"): o.pop(k, None)
    if unc: o["unc"] = unc[:8]
    o["l"] = [x if isinstance(x, str) else {"h": x.get("h", ""), "p": [p for p in x.get("p", []) if p]} for x in o["l"]]
    o["pts"] = [{"t": p.get("t", ""), "w": p.get("w", ""), "d": p.get("d", "")} for p in o.get("pts", []) if p.get("t")]
    place(o); weigh(o)
    o["tips"] = [x for x in o.get("tips", []) if x]
    o["sources"] = [{"title": s.get("title", ""), "url": s.get("url", "")} for s in o.get("sources", []) if isinstance(s, dict) and str(s.get("url", "")).startswith("https://")][:8]
    o.setdefault("kind", "temple"); o.setdefault("parent", None); o.setdefault("dur", 20); o.setdefault("r", 100)
    if o.get("king") in ("", "null"): o["king"] = None
    if str(o.get("kingName") or "").startswith("Не относится"): o["kingName"] = ""
    objs[o["id"]] = o; report.append((o["id"], words(o), len(o["pts"])))
if "chau-say-tevoda" in objs and objs["thommanon"].get("short") == "Томманон" and "Чау" in objs["thommanon"]["name"]:
    pass  # старая объединённая запись останется, пока субагент не сдаст отдельную про Томманон
# координаты и радиусы по OSM
KEEP_OWN = {"srah-srang", "preah-ko", "khleangs", "royal-palace", "beng-mealea", "koh-ker", "phnom-kulen", "west-baray"}
for oid, o in objs.items():
    c = cent.get(oid)
    if c and oid not in KEEP_OWN:
        o["lat"], o["lon"] = c["lat"], c["lon"]
        if c["kind"] != "n" and max(c["w"], c["h"]) > 20: o["r"] = int(max(60, min(700, max(c["w"], c["h"]) * 0.62)))
G_ORDER = ["small", "thom", "grand", "roluos", "west", "far"]
GEO = ("angkor-thom", "east-baray", "west-baray")
# пункт города или водоёма, который сам — отдельное место, ссылается на него (поле o): вторую метку там не ставим
for g in GEO:
    for p in objs[g]["pts"]:
        if not p.get("s"): continue
        x, y = p["s"][0]["g"][:2]
        for o in objs.values():
            if o["id"] not in GEO and math.hypot((o["lon"] - 103.859) * 108270.83 - x, (o["lat"] - 13.4412) * 110574 - y) < 12: p["o"] = o["id"]
# что узнаёт камера (поле k): ключи образцов резьбы и общие сюжеты из tools/train/details.json
def seen(key, oid, titles):
    for t in titles:
        p = next((p for p in objs[oid]["pts"] if p["t"] == t), None) if oid in objs else None
        if p: p.setdefault("k", []).append(key)
        else: print("  КАМЕРА: ключ %s — в %s нет пункта «%s»" % (key, oid, t))
for key, (oid, titles) in details["relief"].items(): seen(key, oid, titles)
for key, where in details["kind"].items():
    for oid, titles in where.items(): seen(key, oid, titles)
for o in objs.values():
    if o["group"] not in G_ORDER: o["group"] = "far"
    w = words(o)
    if "tier" not in o: o["tier"] = 2 if w >= 650 else 3 if w >= 280 else 4
    if o["id"] in GEO: o["geo"] = True
    if o["id"] == "angkor-thom": o["r"] = 2150
ids = sorted(objs, key=lambda i: (G_ORDER.index(objs[i]["group"]), 0 if i in ("angkor-wat", "angkor-thom") else 1, order.index(i) if objs[i].get("tier", 3) <= 2 or i in base_ids else 999, objs[i]["tier"], objs[i]["name"]) if (base_ids := set(t["id"] for t in base["temples"])) else 0)
# маршруты и лента
routes = base["routes"]
for r in routes:
    for s in r["stops"]:
        if s.get("id") and s["id"] not in objs: print("маршрут: нет объекта", r["id"], s["id"])
tl = base["timeline"]
for e in tl:
    if e.get("name") == "Столица в Кох Кере":
        e.update(type="king", id="jayavarman-4", name="Джаяварман IV", years="928–941", tag="Стиль Кох Кер", text="Правит из Кох Кера, в 100 км к северо-востоку, где за двадцать лет вырастает целая столица с семиярусной пирамидой. Ангкор остаётся без двора до 944 года.", temples=[])
    if e.get("name") == "Индуистская реакция":
        e.update(type="king", id="jayavarman-8", name="Джаяварман VIII", years="1243–1295", tag="Индуистская реакция", text="Двор возвращается к культу Шивы. Тысячи изображений Будды сбивают со стен или переделывают в отшельников; следы видны в Байоне, Та Проме и Преа Кхане. При нём построен последний датированный храм Ангкора.", temples=[])
    if e.get("type") == "king": e["temples"] = [i for i in e.get("temples", []) if i in objs]
out = {"temples": [objs[i] for i in ids], "timeline": tl, "routes": routes, "checklist": base["checklist"]}
js = "/* Данные путеводителя по Ангкору. Файл собран скриптом из текстов и координат OpenStreetMap. */\nwindow.ANGKOR = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c") + ";\n"
open("../../data.js", "w", encoding="utf-8").write(js)
json.dump({"objects": [{"id": o["id"], "lat": o["lat"], "lon": o["lon"], "r": o.get("r", 100)} for o in out["temples"]],
           "routes": [{"id": r["id"], "stops": [{k: s.get(k) for k in ("id", "label", "in", "out") if k in ("id", "label") or k in s} for s in r["stops"]]} for r in routes]}, open("../map/objects.json", "w"), ensure_ascii=False)
tot = sum(words(o) for o in out["temples"])
print("объектов %d, из субагентов %d, слов в «Подробно» %d, data.js %d КБ" % (len(out["temples"]), len(report), tot, len(js.encode("utf-8")) // 1024))
for r in report: print("   %-26s %5d слов %3d пунктов" % r)
for b in bad: print("  ОТКЛОНЁН", b)
for i in spots:
    if i not in objs: print("  МЕСТО НЕ ЛЕГЛО: нет объекта", i)
for i in ranks:
    if i not in objs: print("  ВАЖНОСТЬ НЕ ЛЕГЛА: нет объекта", i)
total = sum(len(o["pts"]) for o in out["temples"]); rough = sum(1 for o in out["temples"] for p in o["pts"] if p.get("s") and p["s"][0].get("a"))
print("пунктов «Что смотреть» %d, с местом на карте %d (из них примерно %d), без места %d" % (total, total - len(nowhere), rough, len(nowhere)))
for i, t in nowhere: print("   без места: %s — %s" % (i, t))
print("важность: главное %d, стоит посмотреть %d, можно пропустить %d, без оценки %d" % (*(sum(1 for o in out["temples"] for p in o["pts"] if p.get("r", 2) == r) - (len(unranked) if r == 2 else 0) for r in (1, 2, 3)), len(unranked)))
for i, t in unranked: print("   без оценки: %s — %s" % (i, t))
print("камера знает пунктов: %d" % sum(1 for o in out["temples"] for p in o["pts"] if p.get("k")))
