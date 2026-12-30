import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Читает все плитки OSM один раз и сохраняет компактный pickle: узлы, линии, отношения (без дублей)."""
import glob, pickle, xml.etree.ElementTree as ET, time
t0 = time.time()
nodes, ways, rels, ntags = {}, {}, {}, {}
for fn in sorted(glob.glob("tiles/*.osm")):
    try:
        it = ET.iterparse(fn, events=("end",))
    except ET.ParseError:
        continue
    try:
        for ev, el in it:
            if el.tag == "node":
                i = int(el.get("id"))
                if i not in nodes:
                    nodes[i] = (float(el.get("lon")), float(el.get("lat")))
                    tg = {t.get("k"): t.get("v") for t in el.findall("tag")}
                    if tg and ("name" in tg or "name:en" in tg or "historic" in tg or "place" in tg): ntags[i] = tg
                el.clear()
            elif el.tag == "way":
                i = int(el.get("id"))
                if i not in ways:
                    ways[i] = ([int(n.get("ref")) for n in el.findall("nd")], {t.get("k"): t.get("v") for t in el.findall("tag")})
                el.clear()
            elif el.tag == "relation":
                i = int(el.get("id"))
                if i not in rels:
                    rels[i] = ([(m.get("type"), int(m.get("ref")), m.get("role")) for m in el.findall("member")], {t.get("k"): t.get("v") for t in el.findall("tag")})
                el.clear()
    except ET.ParseError as e:
        print("parse error", fn, e)
pickle.dump((nodes, ways, rels, ntags), open("osm.pkl", "wb"), protocol=4)
print("nodes %d ways %d rels %d tagged nodes %d, %.0fs" % (len(nodes), len(ways), len(rels), len(ntags), time.time() - t0))
