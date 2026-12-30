import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Сюжеты: что в кадре вообще — девата, лев, лингам, перемычка, башни… Линейный слой поверх тех же признаков сети, что и храмы (поле det в model/head.json).
Какому пункту «Что смотреть» подходит сюжет, написано в details.json. Подписи снимков — в kinds.json: eye — глазами, auto — уверенные ответы модели-учителя.
python3 kinds.py fetch     # уменьшенные копии снимков → data/reliefs/ (общая папка с reliefs.py)
python3 kinds.py check     # точность на отложенных сериях: обучение на 4/5, проверка на 1/5, пять раз
python3 kinds.py train     # обучение на всех → model/head.json
Поменялась сеть (model/effb0-vN.onnx) — запусти train ещё раз: признаки у каждой сети свои. Признаки лежат в kinds-<сеть>.npz и досчитываются для новых снимков."""
import base64, hashlib, json, re, sys, numpy as np
from reliefs import path, head
EXTRA = 6   # кроме трёх кадров, как в приложении, ещё шесть случайных: так слой меньше привыкает к композиции
M, D = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)

def load():
    d = json.load(open("kinds.json", encoding="utf-8")); K = sorted(set(d["eye"]) | set(d["auto"])); T = {}
    for part, w in (("eye", 1.0), ("auto", 0.35)):
        for k, v in d[part].items():
            for t in v: T.setdefault(t, [w, set()])[1].add(k)
    return K, T
def crops(p):
    """Кадры снимка: центр и два края (как net() в camera.js), затем случайные."""
    from PIL import Image
    im = Image.open(p).convert("RGB"); w, h = im.size; s = min(w, h); q = s * 0.875; rng = np.random.default_rng(int(_os.path.basename(p)[:8], 16)); cut = lambda b: ((np.asarray(im.resize((224, 224), Image.BILINEAR, box=b), np.float32) / 255 - M) / D).transpose(2, 0, 1)
    out = [cut(b) for b in [((w - q) / 2, (h - q) / 2, (w + q) / 2, (h + q) / 2)] + ([(0, 0, s, s), (w - s, h - s, w, h)] if max(w, h) > s * 1.15 else [(0, 0, w, h)] * 2)]
    for _ in range(EXTRA):
        z = s * rng.uniform(0.45, 1); r = rng.uniform(0.85, 1.18); cw, ch = min(w, z * r), min(h, z / r); x, y = rng.uniform(0, w - cw), rng.uniform(0, h - ch); out.append(cut((x, y, x + cw, y + ch)) * rng.uniform(0.8, 1.2) + rng.uniform(-0.2, 0.2))
    return np.stack(out)
def features(T):
    import onnxruntime as ort
    from concurrent.futures import ThreadPoolExecutor
    net = head()["model"]; f = "kinds-%s.npz" % net.split(".")[0]; old = dict(np.load(f, allow_pickle=True)) if _os.path.exists(f) else {"T": np.array([], object), "X": np.zeros((0, 3 + EXTRA, 1280), np.float16)}
    have = set(old["T"].tolist()); new = [t for t in T if t not in have and _os.path.exists(path(t))]; miss = sum(not _os.path.exists(path(t)) for t in T if t not in have); X = [old["X"]]
    if miss: print("нет на диске снимков:", miss, "— запусти fetch")
    s = ort.InferenceSession("../../model/" + net, providers=["CPUExecutionProvider"])
    with ThreadPoolExecutor(3) as ex:
        for i in range(0, len(new), 24):
            c = np.concatenate(list(ex.map(lambda t: crops(path(t)), new[i:i + 24]))); X.append(s.run(None, {"input": c.astype(np.float32)})[0].reshape(-1, 3 + EXTRA, 1280).astype(np.float16))
            if i % 480 == 0: print("признаки", i, "из", len(new), flush=True)
    A, N = np.concatenate(X), old["T"].tolist() + new
    if new: np.savez(f, T=np.array(N, object), X=A)
    ix = {t: i for i, t in enumerate(N)}; L = [t for t in T if t in ix]; return L, A[[ix[t] for t in L]].astype(np.float32)

def fit(F, Y, w, l2=0.003, steps=90):
    """Softmax на нормированных признаках. Редким сюжетам вес больше (корень из обратной частоты). Возвращает W, b для исходных признаков и q — долю сюжета в обучении."""
    import torch
    F, Y, w = map(lambda a: torch.from_numpy(np.asarray(a, np.float32)), (F, Y, w)); C = Y.shape[1]; Y = 0.97 * Y + 0.03 / C; n = (Y * w[:, None]).sum(0); w = w * (Y @ (n.sum() / C / (n + 3)) ** 0.5); w = w / w.mean()
    mu, sd = F[:, 0].mean(0), F[:, 0].std(0) + 1e-3; V = F.shape[1]; X = ((F - mu) / sd).permute(1, 0, 2).reshape(-1, F.shape[2]); T, z = Y.repeat(V, 1), w.repeat(V); q = (Y * w[:, None]).sum(0) / w.sum()
    W, b = torch.zeros(X.shape[1], C, requires_grad=True), torch.log(q + 1e-4).clone().requires_grad_(True); o = torch.optim.LBFGS([W, b], max_iter=steps, history_size=12, line_search_fn="strong_wolfe", tolerance_change=1e-7)
    def f(): o.zero_grad(); l = -(z * (T * torch.log_softmax(X @ W + b, 1)).sum(1)).sum() / z.sum() + l2 * (W ** 2).sum(); l.backward(); return l
    o.step(f); W, b = W.detach(), b.detach(); W = W / sd[:, None]; return W.T.numpy(), (b - mu @ W).numpy(), q.numpy()
def answer(F, W, b): L = F[:, :3] @ W.T + b; L = np.exp(L - L.max(2, keepdims=True)); return (L / L.sum(2, keepdims=True)).mean(1)   # как в приложении: среднее по трём кадрам
def data():
    K, T = load(); L, F = features(T); Y = np.array([[1 / len(T[t][1]) if k in T[t][1] else 0 for k in K] for t in L], np.float32); return K, T, L, F, Y, np.array([T[t][0] for t in L], np.float32)

def check():
    K, T, L, F, Y, w = data(); series = lambda t: re.sub(r"[\d()\s_.,-]+", "", t.rsplit(".", 1)[0]).lower() or t; part = np.array([int(hashlib.md5(series(t).encode()).hexdigest(), 16) % 5 for t in L]); P = np.zeros_like(Y)
    for a in range(5): W, b, _ = fit(F[part != a], Y[part != a], w[part != a]); P[part == a] = answer(F[part == a], W, b); print("часть", a + 1, "из 5", flush=True)
    eye = w == 1; o = np.argsort(-P, 1); ok = np.take_along_axis(Y > 0, o, 1); print("снимков %d: верный сюжет первый %.3f, в тройке %.3f" % (eye.sum(), ok[eye, 0].mean(), ok[eye, :3].any(1).mean()))
    for i in np.argsort(-(Y[eye] > 0).sum(0)):
        m = eye & (Y[:, i] > 0)
        if m.any(): print("  %-12s %4d  первый %.2f  в тройке %.2f" % (K[i], m.sum(), ok[m, 0].mean(), (o[m, :3] == i).any(1).mean()))
def train():
    K, T, L, F, Y, w = data(); W, b, q = fit(F, Y, w); s = np.abs(W).max(1) / 127; Z = np.round(W / s[:, None]).astype(np.int8)
    head(det={"classes": K, "W": base64.b64encode(Z.tobytes()).decode(), "s": [float("%.6g" % v) for v in s], "b": [round(float(v), 4) for v in b], "q": [round(float(v), 5) for v in q]})
    P, P8 = answer(F, W, b), answer(F, Z * s[:, None], b); print("снимков %d, сюжетов %d; сжатие до байта меняет ответ не больше чем на %.3f; head.json %d КБ" % (len(L), len(K), np.abs(P - P8).max(), _os.path.getsize("../../model/head.json") // 1024))

if __name__ == "__main__":
    a = sys.argv[1:]
    if a == ["fetch"]:
        import reliefs; reliefs.fetch(list(load()[1]))
    elif a == ["check"]: check()
    elif a == ["train"]: train()
    else: print(__doc__)
