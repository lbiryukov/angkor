import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""База образцов для узнавания рельефов и других деталей (relief.js).
python3 reliefs.py fetch                 # уменьшенные копии снимков из reliefs.json → data/reliefs/
python3 reliefs.py build reliefs-v2.bin  # точки снимков → model/reliefs-v2.bin и поле relief в model/head.json
reliefs.json: ключ детали → названия снимков на Commons. Что значит ключ, написано в details.json; ключ «@id места» доказывает только само место.
В базе нет снимков: только описания характерных точек, по которым картинку не восстановить. Каждой новой базе давай новое имя файла: sw.js берёт её из кэша."""
import json, struct, subprocess, sys, tempfile, time, numpy as np
from concurrent.futures import ThreadPoolExecutor
SIDE, POINTS, D, K = 480, 320, 32, 256   # длинная сторона образца, точек с образца, чисел в описании точки, «слов»
MAGIC = 0x33464c52
import hashlib
path = lambda t: "data/reliefs/%s.jpg" % hashlib.md5(t.encode("utf-8")).hexdigest()[:12]
def listed(): return [(t, k) for k, v in json.load(open("reliefs.json", encoding="utf-8")).items() for t in v]

HEAD = "../../model/head.json"
def head(**f):
    """Содержимое model/head.json; поля f дописывает и сохраняет."""
    h = json.load(open(HEAD, encoding="utf-8")) if _os.path.exists(HEAD) else {}; h.update(f)
    if f: json.dump(h, open(HEAD, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    return h
def save_temples(new):
    """Новый классификатор храмов → head.json. База образцов (relief) остаётся, сюжеты (det) — только если сеть та же: они считаются по её признакам."""
    old = head(); new = {**new, **{k: old[k] for k in ("relief", "det") if k in old and (k == "relief" or old.get("model") == new["model"])}}
    json.dump(new, open(HEAD, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    if "det" in old and "det" not in new: print("Сюжеты убраны из head.json, у новой сети другие признаки. Запусти: python3 kinds.py train")

def fetch(titles=None):
    import requests, thumbs, wm
    _os.makedirs("data/reliefs", exist_ok=True); L = [t for t in titles or [t for t, _ in listed()] if not _os.path.exists(path(t))]; bad = []; print("скачать", len(L), flush=True)
    for i, t in enumerate(L):
        for w in (500, 500, 500, 330):   # 330 — если снимок сам не шире 500
            try: r = wm.S.get(thumbs.thumb_url("File:" + t, w), timeout=40)
            except requests.exceptions.ProxyError as e: sys.exit("сеть не пускает: " + str(e)[:120])
            except requests.RequestException: time.sleep(5); continue
            if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"): open(path(t), "wb").write(r.content); break
            if r.status_code == 429: time.sleep(float(r.headers.get("retry-after", "20") or 20) + 1)
        else: bad.append(t)
        time.sleep(0.4)
        if i % 100 == 99: print(i + 1, "из", len(L), flush=True)
    print("готово; не скачались:", bad)

def gray(p):
    """Яркость, уменьшенная до SIDE по длинной стороне: так же, как кадр в телефоне."""
    from PIL import Image
    im = Image.open(p).convert("L"); q = SIDE / max(im.size); return np.asarray(im.resize((max(1, round(im.width * q)), max(1, round(im.height * q))), Image.BOX if q < 1 else Image.BICUBIC))
def points(P, jobs=4):
    """Точки и описания каждого снимка: их считает relief.js в node."""
    def part(p):
        G = [gray(x) for x in p]; f = tempfile.mktemp(prefix="relief"); open(f, "wb").write(struct.pack("<I", len(G)) + b"".join(struct.pack("<HH", g.shape[1], g.shape[0]) + g.tobytes() for g in G))
        subprocess.run(["node", "points.js", f, f + ".out", str(POINTS)], check=True); b = open(f + ".out", "rb").read(); _os.remove(f); _os.remove(f + ".out"); o, R = 0, []
        for g in G:
            n, = struct.unpack_from("<I", b, o); o += 4; xy = np.frombuffer(b, np.float32, n * 3, o).reshape(n, 3); o += n * 12; d = np.frombuffer(b, np.float32, n * 128, o).reshape(n, 128); o += n * 512; R.append((xy, d, g.shape[1], g.shape[0]))
        return R
    with ThreadPoolExecutor(jobs) as ex: return [r for q in ex.map(part, [P[i:i + 40] for i in range(0, len(P), 40)]) for r in q]

def pack(F, names):
    """F: точки снимков, names: ключ каждого → байты базы. Точка занимает 21 байт: 32 числа по 4 бита, место, масштаб, номер образца."""
    from sklearn.cluster import MiniBatchKMeans
    keys = sorted(set(names)); A = np.concatenate([d[::5] for _, d, _, _ in F]); mu = A.mean(0); P = np.linalg.eigh(np.cov((A - mu).T))[1][:, ::-1][:, :D].astype(np.float32); X, Q, view = [], [], []
    for (xy, d, w, h), k in zip(F, names):
        d = (d - mu) @ P; X.append((d / (np.linalg.norm(d, axis=1, keepdims=True) + 1e-9)).astype(np.float32)); view.append([keys.index(k), w, h, len(d)])
        Q.append(np.c_[np.round(xy[:, 0] * 255 / SIDE), np.round(xy[:, 1] * 255 / SIDE), np.round(np.log2(xy[:, 2]) * 40)].clip(0, 255).astype(np.uint8))
    X, Q = np.concatenate(X), np.concatenate(Q); C = MiniBatchKMeans(K, random_state=0, batch_size=4096, n_init=2, max_iter=60).fit(X).cluster_centers_.astype(np.float32); C /= np.linalg.norm(C, axis=1, keepdims=True)
    word = (X @ C.T).argmax(1); step = (X.std(0) * 0.335).astype(np.float32); q = (np.clip(np.round(X / step), -8, 7) + 8).astype(np.uint8); q = q[:, ::2] | (q[:, 1::2] << 4)
    o = np.argsort(word, kind="stable"); of = np.repeat(np.arange(len(F)), [v[3] for v in view]).astype(np.uint16)[o]; Q, q = Q[o], q[o]
    h = json.dumps({"K": K, "N": len(X), "side": SIDE, "keys": keys, "view": view}, separators=(",", ":"), ensure_ascii=False).encode(); h += b" " * (-len(h) % 4)
    return struct.pack("<II", MAGIC, len(h)) + h + mu.astype(np.float32).tobytes() + P.T.copy().tobytes() + C.tobytes() + step.tobytes() + np.bincount(word, minlength=K).astype(np.uint32).tobytes() + of.tobytes() + (b"\0\0" if len(X) % 2 else b"") + Q.T.copy().tobytes() + q.tobytes()

def build(name):
    L = [(t, k) for t, k in listed() if _os.path.exists(path(t))]; miss = len(listed()) - len(L); b = pack(points([path(t) for t, _ in L]), [k for _, k in L]); open("../../model/" + name, "wb").write(b)
    old = head().get("relief"); head(relief=name)
    print("%s: образцов %d (без файла %d), ключей %d, %.1f МБ" % (name, len(L), miss, len({k for _, k in L}), len(b) / 1e6), "; старый файл %s удали из model/" % old if old not in (None, name) else "")

if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["fetch"]: fetch()
    elif a[:1] == ["build"] and len(a) == 2: build(a[1])
    else: print(__doc__)
