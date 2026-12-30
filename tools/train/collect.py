import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Списки файлов по категориям Commons. Возобновляемо: результат дописывается в lists.json после каждой категории."""
import json, os, sys, time, wm
CATS = {
 "angkor-wat": ["Angkor Wat"], "south-gate": ["South gate of Angkor Thom"], "bayon": ["Bayon"], "baphuon": ["Baphuon"],
 "phimeanakas": ["Phimeanakas"], "elephants": ["Terrace of the Elephants"], "leper-king": ["Terrace of the Leper King"],
 "thommanon": ["Thommanon", "Chao Say Tevoda"], "ta-keo": ["Ta Keo"], "ta-prohm": ["Ta Prohm"], "banteay-kdei": ["Banteay Kdei"],
 "srah-srang": ["Srah Srang"], "prasat-kravan": ["Prasat Kravan"], "phnom-bakheng": ["Phnom Bakheng"],
 "baksei-chamkrong": ["Baksei Chamkrong"], "preah-khan": ["Preah Khan"], "neak-pean": ["Neak Pean"], "ta-som": ["Ta Som"],
 "east-mebon": ["Eastern Mebon"], "pre-rup": ["Pre Rup"], "banteay-srei": ["Banteay Srei"], "banteay-samre": ["Banteay Samré"], "bakong": ["Bakong"],
 "preah-ko": ["Preah Ko"], "lolei": ["Lolei"],
}
OUT = "lists.json"
data = json.load(open(OUT, encoding="utf-8")) if os.path.exists(OUT) else {}
def save(): json.dump(data, open(OUT, "w", encoding="utf-8"), ensure_ascii=False)
t0 = time.time()
for key in ["_find_mebon", "_find_tevoda"]:
    if key in data: continue
    j = wm.api(action="query", list="search", srnamespace=14, srsearch="Mebon" if "mebon" in key else "Tevoda", srlimit=20)
    if j: data[key] = [s["title"] for s in j["query"]["search"]]; save(); print(key, data[key], flush=True)
for tid, cats in CATS.items():
    for c in cats:
        k = tid + "|" + c
        if k in data: continue
        j = wm.api(action="query", list="categorymembers", cmtitle="Category:" + c, cmtype="file", cmlimit=500)
        if not j: print("FAIL", k, flush=True); continue
        data[k] = [m["title"] for m in j["query"]["categorymembers"]]; save()
        print("%4.0fs %-34s %d" % (time.time() - t0, k, len(data[k])), flush=True)
print("done", len(data), flush=True)
