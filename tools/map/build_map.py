import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Строит данные карты из OSM: слои для отрисовки, центры объектов, маршруты по дорогам. Выход: map.js, osm_centroids.json."""
import pickle, json, math, heapq, sys, collections
nodes, ways, rels, ntags = pickle.load(open("osm.pkl", "rb"))
LON0, LAT0 = 103.8590, 13.4412
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574.0
def P(lon, lat): return ((lon - LON0) * KX, (lat - LAT0) * KY)
XY = {i: P(*ll) for i, ll in nodes.items()}

# ---------- соответствие имён OSM нашим объектам ----------
NAMES = {
 'angkor-wat': ['Angkor Wat'], 'bayon': ['Bayon'], 'baphuon': ['Baphuon temple'], 'phimeanakas': ['Phimeanakas'],
 'elephants': ['Terrace of the Elephants'], 'leper-king': ['Terrace of the Leper King'],
 'south-gate': ['Angkor Thom South Gate', 'South Gate;Kuk Ta Pech', 'South Gate'], 'north-gate': ['Angkor Thom North Gate', 'North Gate;Kuk Ta Loek', 'North Gate'],
 'west-gate': ['Angkor Thom West Gate', 'West Gate;Kuk Ta Reach'], 'east-gate': ['East gate - Gate of the dead', 'East Gate'], 'victory-gate': ['Victory Gate'],
 'prasat-chrung': ['Prasat Chrung Southeast'], 'thommanon': ['Thommanon'], 'chau-say-tevoda': ['Prasat Chau Say Tevoda'], 'ta-keo': ['Ta Keo'], 'ta-nei': ['Ta Nei'],
 'ta-prohm': ['Ta Prohm', 'Ta Prohm Temple'], 'banteay-kdei': ['Banteay Kdei'], 'srah-srang': ['Srah Srang'], 'prasat-kravan': ['Kravan Temple', 'Kravan temple'],
 'bat-chum': ['Bat Chum'], 'phnom-bakheng': ['Phnom Bakheng'], 'baksei-chamkrong': ['Baksei Chamkrong'], 'prasat-bei': ['Prasat Bei'], 'thma-bay-kaek': ['Prasat Thma Bay Kaek'],
 'preah-khan': ['Preah Khan'], 'neak-pean': ['Neak Pean', 'Neak Poun temple'], 'krol-ko': ['Krol Ko', 'Krol Ko temple'], 'ta-som': ['Ta Som'],
 'banteay-prei': ['Banteay Prei', 'Bantaey Prei temple'], 'prasat-prei': ['Prasat Prei'], 'banteay-thom': ['Banteay Thom'], 'tonle-snguot': ['Tonle Sngout temple'],
 'east-mebon': ['East Mebon temple'], 'pre-rup': ['Pre Rup'], 'east-baray': ['East Baray'], 'leak-neang': ['Prasat Leak Neang'], 'hospital-chapel': ['Leak Neang temple;Prasat Leak Neang (Nokor Thom)'], 'kutisvara': ['Kutisvara temple', 'Prasat Kutisvara'], 'royal-palace': ['Angkor Thom Royal Palace', 'Royal Palace of Angkor Thom'], 'angkor-museum': ['Angkor National Museum'],
 'banteay-srei': ['Banteay Srei Temple'], 'banteay-samre': ['Banteay Samré'], 'bakong': ['Bakong'], 'preah-ko': ['Preah Koh'], 'lolei': ['Lolei Temple', 'Lolei'],
 'prei-monti': ['Prasat Prei Monti', 'Prasat Preah Monti'], 'kbal-spean': ['Kbal Spean'], 'phnom-bok': ['Phnom Bok'], 'chau-srei-vibol': ['Chau Srei Vibol'],
 'west-mebon': ['West Mebon'], 'ak-yum': ['Ak Yum'], 'phnom-krom': ['Phnom Krom'], 'wat-athvea': ['Wat Athvear'], 'ta-prohm-kel': ['Ta Prohm Kel'],
 'prasat-suor-prat': ['Prasat Suor Prat'], 'khleangs': ['North Khleang temple', 'South Khleang temple'], 'preah-pithu': ['Preah Pithu Group', 'Preah Pithu'],
 'tep-pranam': ['Tep Pranam'], 'preah-palilay': ['Preah Palilay'], 'vihear-prampil-loveng': ['Wat Preah Vihear Bram Pi Lveng'], 'mangalartha': ['Mangalartha', 'Prasat Top (East)'],
 'western-prasat-top': ['Prasat Top West'], 'spean-thma': ['Spean Thmor bridge'], 'angkor-thom': ['Angkor Thom'],
}
def nm(t): return t.get('name:en') or t.get('name') or ''
def way_pts(wid):
    w = ways.get(wid); return [XY[n] for n in w[0] if n in XY] if w else []
def rel_pts(rid, seen=None):
    seen = seen or set(); pts = []
    if rid in seen: return pts
    seen.add(rid)
    for typ, ref, role in rels[rid][0]:
        if typ == 'way': pts += way_pts(ref)
        elif typ == 'node' and ref in XY: pts.append(XY[ref])
        elif typ == 'relation' and ref in rels: pts += rel_pts(ref, seen)
    return pts
cands = collections.defaultdict(list)   # имя -> [(kind, pts)]
for i, (nd, t) in ways.items():
    if nm(t): cands[nm(t)].append(('w', way_pts(i), t))
for i, (m, t) in rels.items():
    if nm(t) and t.get('type') != 'route': cands[nm(t)].append(('r', rel_pts(i), t))
for i, t in ntags.items():
    if nm(t): cands[nm(t)].append(('n', [XY[i]], t))
cent = {}
for oid, names in NAMES.items():
    best = None
    for n in names:
        for kind, pts, t in cands.get(n, []):
            if not pts: continue
            if not any(k in t for k in ('historic', 'ruins', 'building', 'tourism', 'amenity', 'natural', 'water', 'place', 'bridge', 'man_made', 'landuse', 'barrier')): continue
            xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
            w, h = max(xs) - min(xs), max(ys) - min(ys)
            score = (2 if kind != 'n' else 1, w * h)
            if best is None or score > best[0]: best = (score, ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2), w, h, n, kind)
        if best: break   # имена перечислены по убыванию точности: берём первое найденное
    if best:
        (cx, cy), w, h = best[1], best[2], best[3]
        cent[oid] = {'lat': round(LAT0 + cy / KY, 5), 'lon': round(LON0 + cx / KX, 5), 'w': round(w), 'h': round(h), 'osm': best[4], 'kind': best[5]}
json.dump(cent, open('osm_centroids.json', 'w'), ensure_ascii=False, indent=0)
obj = json.load(open('objects.json'))
print('centroids', len(cent), 'of', len(NAMES), '| missing:', [k for k in NAMES if k not in cent])
for o in obj['objects']:
    c = cent.get(o['id'])
    if c:
        d = math.hypot((c['lon'] - o['lon']) * KX, (c['lat'] - o['lat']) * KY)
        print('  %-18s сдвиг %4.0f м  размер %4d×%-4d м  (%s)' % (o['id'], d, c['w'], c['h'], c['osm']))
    else: print('  %-18s нет в OSM' % o['id'])

# ---------- геометрия ----------
def simplify(pts, tol):
    if len(pts) < 3: return pts
    if pts[0] == pts[-1] and len(pts) > 4:   # кольцо: режем в самой дальней от начала точке и упрощаем половины
        far = max(range(len(pts)), key=lambda i: (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2)
        if 0 < far < len(pts) - 1:
            return _dp(pts[:far + 1], tol)[:-1] + _dp(pts[far:], tol)
    return _dp(pts, tol)
def _dp(pts, tol):
    if len(pts) < 3: return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True; st = [(0, len(pts) - 1)]
    while st:
        a, b = st.pop()
        if b <= a + 1: continue
        ax, ay = pts[a]; bx, by = pts[b]; dx, dy = bx - ax, by - ay; L = math.hypot(dx, dy) or 1e-9
        md, mi = -1, -1
        for i in range(a + 1, b):
            d = abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L
            if d > md: md, mi = d, i
        if md > tol: keep[mi] = True; st += [(a, mi), (mi, b)]
    return [p for p, k in zip(pts, keep) if k]
def enc(pts):
    out = []; px = py = 0
    for x, y in pts:
        x, y = int(round(x)), int(round(y)); out += [x - px, y - py]; px, py = x, y
    return out
def area(pts):
    return abs(sum(pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1] for i in range(len(pts) - 1))) / 2
def rings_of_rel(rid):
    """Сшивает внешние и внутренние кольца мультиполигона."""
    res = {'outer': [], 'inner': []}
    for role in ('outer', 'inner'):
        segs = [list(ways[ref][0]) for typ, ref, r in rels[rid][0] if typ == 'way' and (r or 'outer') == role and ref in ways]
        segs = [sg for sg in segs if len(sg) > 1]
        while segs:
            ring = segs.pop(0); grown = True
            while ring[0] != ring[-1] and grown:
                grown = False
                for i, sg in enumerate(segs):
                    if sg[0] == ring[-1]: ring += sg[1:]; segs.pop(i); grown = True; break
                    if sg[-1] == ring[-1]: ring += sg[-2::-1]; segs.pop(i); grown = True; break
                    if sg[-1] == ring[0]: ring = sg[:-1] + ring; segs.pop(i); grown = True; break
                    if sg[0] == ring[0]: ring = sg[:0:-1] + ring; segs.pop(i); grown = True; break
            pts = [XY[n] for n in ring if n in XY]
            if len(pts) >= 4: res[role].append(pts)
    return res

OBJ = {o['id']: P(o['lon'], o['lat']) + (o['r'],) for o in obj['objects']}
for oid, c in cent.items():
    if oid in ('srah-srang', 'preah-ko'): continue   # у этих двух точнее наши координаты (терраса и башни), а не центр полигона
    OBJ[oid] = P(c['lon'], c['lat']) + (max(60, min(600, max(c['w'], c['h']) / 2)),)
def near_obj(pts, extra):
    for x, y in pts[::max(1, len(pts) // 6)] + [pts[-1]]:
        for ox, oy, r in OBJ.values():
            if abs(x - ox) < r + extra and abs(y - oy) < r + extra: return True
    return False
PARK_S = (13.3975 - LAT0) * KY          # южнее начинается город
def in_park(pts): return pts[0][1] > PARK_S or pts[-1][1] > PARK_S

L = {'forest': [], 'water': [], 'wline': [], 'ra': [], 'rb': [], 'rc': [], 'rd': [], 'wall': [], 'bld': []}
# лес и вода: линии-полигоны и мультиполигоны
def add_poly(layer, outer, inner, tol, min_area):
    o = simplify(outer, tol)
    if len(o) < 4 or area(o) < min_area: return
    L[layer].append([enc(o)] + [enc(simplify(i, tol)) for i in inner if area(i) > min_area / 2 and len(simplify(i, tol)) >= 4])
used = set()
for rid, (m, t) in rels.items():
    lay = 'water' if (t.get('natural') == 'water' or t.get('landuse') in ('reservoir', 'basin') or t.get('waterway') == 'riverbank') else 'forest' if (t.get('natural') == 'wood' or t.get('landuse') == 'forest') else None
    if not lay: continue
    rg = rings_of_rel(rid)
    for typ, ref, r in m:
        if typ == 'way': used.add(ref)
    for o in rg['outer']:
        ox = [p[0] for p in o]; oy = [p[1] for p in o]
        inn = [i for i in rg['inner'] if min(ox) <= i[0][0] <= max(ox) and min(oy) <= i[0][1] <= max(oy)]
        add_poly(lay, o, inn, 2.5 if lay == 'water' else 18, 150 if lay == 'water' else 20000)
for wid, (nd, t) in ways.items():
    if len(nd) < 2: continue
    pts = [XY[n] for n in nd if n in XY]
    if len(pts) < 2: continue
    closed = nd[0] == nd[-1] and len(pts) >= 4
    if closed and wid not in used and (t.get('natural') == 'water' or t.get('landuse') in ('reservoir', 'basin')):
        if in_park(pts) or area(pts) > 4000: add_poly('water', pts, [], 2.5, 150)
    elif closed and wid not in used and (t.get('natural') == 'wood' or t.get('landuse') == 'forest'):
        add_poly('forest', pts, [], 18, 20000)
    elif t.get('waterway') in ('river', 'canal'):
        if t.get('waterway') == 'river' or in_park(pts): L['wline'].append(enc(simplify(pts, 5)))
    hw = t.get('highway')
    if hw:
        if hw in ('trunk', 'primary', 'secondary', 'trunk_link', 'primary_link', 'secondary_link'): L['ra'].append(enc(simplify(pts, 4)))
        elif hw in ('tertiary', 'unclassified', 'tertiary_link'): L['rb'].append(enc(simplify(pts, 5)))
        elif hw in ('residential', 'living_street', 'service', 'track', 'cycleway'):
            if in_park(pts) or near_obj(pts, 500): L['rc'].append(enc(simplify(pts, 5)))
        elif hw in ('footway', 'path', 'pedestrian', 'steps'):
            if near_obj(pts, 250): L['rd'].append(enc(simplify(pts, 2.5)))
    if t.get('barrier') in ('wall', 'city_wall', 'retaining_wall') or t.get('historic') == 'citywalls':
        if in_park(pts) or near_obj(pts, 300): L['wall'].append(enc(simplify(pts, 1.5)))
    elif closed and 'building' in t or closed and t.get('historic') in ('ruins', 'archaeological_site', 'monument') and area(pts) < 60000:
        old = t.get('building') in ('ruins', 'temple') or 'historic' in t or 'ruins' in t or t.get('tourism') == 'attraction' or t.get('amenity') == 'place_of_worship'
        if (old and (in_park(pts) or near_obj(pts, 400))) or near_obj(pts, 60):
            if area(pts) >= 6: L['bld'].append(enc(simplify(pts, 0.8)))
for rid, (m, t) in rels.items():   # здания-мультиполигоны (галереи с дворами)
    if 'building' in t or t.get('historic') in ('ruins',):
        rg = rings_of_rel(rid)
        for o in rg['outer']:
            if area(o) < 60000 and (in_park(o) or near_obj(o, 400)): L['bld'].append(enc(simplify(o, 0.8)))
print({k: (len(v), len(json.dumps(v, separators=(',', ':'))) // 1024) for k, v in L.items()}, 'KB')

# ---------- граф дорог и маршруты ----------
COST = {'trunk': 1.0, 'primary': 1.0, 'secondary': 1.0, 'tertiary': 1.1, 'unclassified': 1.25, 'residential': 1.6, 'living_street': 1.6, 'service': 1.8, 'track': 2.2,
        'trunk_link': 1.0, 'primary_link': 1.0, 'secondary_link': 1.0, 'tertiary_link': 1.1, 'pedestrian': 5, 'footway': 5, 'path': 5, 'steps': 8, 'cycleway': 3}
def closed(t):   # машинам и тук-тукам сюда нельзя: пешком пройти можно, в маршрут на колёсах такая дорога не годится
    return (t.get('motor_vehicle') or t.get('vehicle')) in ('no', 'private')
G = collections.defaultdict(list); drive = set()
for wid, (nd, t) in ways.items():
    c = COST.get(t.get('highway'))
    if not c or t.get('access') in ('no', 'private'): continue
    shut = closed(t)
    for a, b in zip(nd, nd[1:]):
        if a in XY and b in XY:
            d = math.hypot(XY[a][0] - XY[b][0], XY[a][1] - XY[b][1])
            G[a].append((b, d * c, shut)); G[b].append((a, d * c, shut))
            if c < 3 and not shut: drive.add(a); drive.add(b)
drive = list(drive)
main = set()
for wid, (nd, t) in ways.items():
    if t.get('highway') in ('trunk', 'primary', 'secondary', 'tertiary', 'unclassified') and not closed(t): main.update(n for n in nd if n in XY)
main = list(main); anynode = list(G.keys())
def nearest(pool, x, y):
    b = min(pool, key=lambda n: (XY[n][0] - x) ** 2 + (XY[n][1] - y) ** 2)
    return b, math.hypot(XY[b][0] - x, XY[b][1] - y)
def snap(x, y):
    n, d = nearest(main, x, y)
    if d > 450: n, d = nearest(drive, x, y)
    return n, d
# подъезды к большим храмам: где останавливается транспорт
ACCESS = {'angkor-wat': (13.41247, 103.85935), 'ta-prohm': (13.43497, 103.88430), 'preah-khan': (13.46195, 103.86660), 'banteay-kdei': (13.42985, 103.90170),
          'neak-pean': (13.46747, 103.89485), 'phnom-bakheng': (13.42440, 103.85975), 'banteay-srei': (13.59890, 103.96400), 'bakong': (13.33600, 103.97700)}
def path(a, b, car=False):
    dist = {a: 0}; prev = {}; pq = [(0, a)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == b: break
        if d > dist.get(u, 1e18): continue
        for v, w, shut in G[u]:
            if car and shut: continue
            nd_ = d + w
            if nd_ < dist.get(v, 1e18): dist[v] = nd_; prev[v] = u; heapq.heappush(pq, (nd_, v))
    if b not in dist: return None
    out = [b]
    while out[-1] != a: out.append(prev[out[-1]])
    return out[::-1]
TOWN = P(103.8597, 13.3626)   # центр Сием-Рипа, откуда выезжают
BOUNDS = P(103.76, 13.275) + P(104.03, 13.70)   # края карты
def on_map(x, y): return BOUNDS[0] < x < BOUNDS[2] and BOUNDS[1] < y < BOUNDS[3]
routes_out = {}
for r in obj['routes']:
    pts_seq = []
    for s in r['stops']:
        if s['id'] and s['id'] in OBJ: pts_seq.append((s['id'], OBJ[s['id']][0], OBJ[s['id']][1], s.get('in'), s.get('out')))
        elif s['label'] and 'Сием-Рип' in s['label']: pts_seq.append((None, TOWN[0], TOWN[1], None, None))
    legs = []; total = 0
    for (ida, ax, ay, _, leave), (idb, bx, by, gate, _) in zip(pts_seq, pts_seq[1:]):   # gate: вход, к которому подъезжаем, leave: выход, где ждёт водитель, если это не обычный подъезд
        if not (on_map(ax, ay) and on_map(bx, by)):   # одна из точек за краем карты: линии нет, время берётся из плана (go)
            legs.append({'a': ida, 'b': idb, 'off': True}); continue
        straight = math.hypot(ax - bx, ay - by)
        if straight < 700 and not leave:      # соседние точки: идём пешком по тропам, а если тропы петляют — по прямой; задан out — там ждёт водитель, едем
            na, _ = nearest(anynode, ax, ay); nb, _ = nearest(anynode, bx, by)
            p = path(na, nb) if na != nb else [na]
            line = [(ax, ay)] + [XY[n] for n in (p or [])] + [(bx, by)]
            ln = sum(math.hypot(line[i][0] - line[i + 1][0], line[i][1] - line[i + 1][1]) for i in range(len(line) - 1))
            if not p or ln > 2.2 * straight + 150: line = [(ax, ay), (bx, by)]
            walk = True
        else:
            out = [P(lo, la) for la, lo in zip(leave[::2], leave[1::2])] if leave else []   # выход пешком: ворота и дальше до места, где ждёт водитель
            qa = out[-1] if out else P(ACCESS[ida][1], ACCESS[ida][0]) if ida in ACCESS else (ax, ay); qb = P(gate[1], gate[0]) if gate else P(ACCESS[idb][1], ACCESS[idb][0]) if idb in ACCESS else (bx, by)
            na, da = snap(*qa); nb, db = snap(*qb)
            p = path(na, nb, True) if na != nb else [na]
            if not p: print('NO PATH', r['id'], ida, idb); continue
            line = [(ax, ay)] + (out or ([qa] if ida in ACCESS else [])) + [XY[n] for n in p] + ([qb] if gate or idb in ACCESS else []) + [(bx, by)]
            walk = False
        km = sum(math.hypot(line[i][0] - line[i + 1][0], line[i][1] - line[i + 1][1]) for i in range(len(line) - 1)) / 1000
        total += km
        legs.append({'a': ida, 'b': idb, 'km': round(km, 2), 'walk': walk, 'min': int(round(km * 1000 / 70)) if walk else int(round(km / (35 if km > 8 else 25) * 60 + 2)), 'p': enc(simplify(line, 4))})
    routes_out[r['id']] = legs
    print('route %-6s legs %2d  %.1f км  ' % (r['id'], len(legs), total), [(l['a'] or 'город', l['b'] or 'город', l.get('km'), l.get('min')) for l in legs])
bx = [p[0] for p in XY.values()]; by = [p[1] for p in XY.values()]
out = {'origin': [LON0, LAT0], 'k': [round(KX, 2), KY], 'bounds': [int(v) for v in BOUNDS], 'layers': L, 'routes': routes_out}
if _os.path.exists('far.json'): out['far'] = json.load(open('far.json'))   # дороги и вода дальних мест: их готовит far.py
js = 'window.ANGKOR_MAP=' + json.dumps(out, separators=(',', ':'), ensure_ascii=False) + ';\n'
open('../../mapdata.js', 'w', encoding='utf-8').write(js)
print('mapdata.js %d KB' % (len(js) // 1024))
