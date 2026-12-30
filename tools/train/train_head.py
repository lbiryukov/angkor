import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Перекрёстная проверка и итоговая «голова». python3 train_head.py emb_<модель>_aug.npz <имя.onnx> [C]
Печатает точность: по одному центральному кадру; с подсказкой места (кандидаты — храмы не дальше 1,2 км от истинного)."""
import sys, json, base64, math, numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import normalize
fn, onnx_name = sys.argv[1], sys.argv[2]; C = float(sys.argv[3]) if len(sys.argv) > 3 else 20
d = np.load(fn, allow_pickle=True); X, y, view, files, classes = normalize(d["X"]), d["y"], d["view"], d["files"], [str(c) for c in d["classes"]]
base = json.load(open("../content/base.json", encoding="utf-8")); T = {t["id"]: t for t in base["temples"]}
def dist(a, b):
    kx = 111320 * math.cos(math.radians(13.44)); return math.hypot((a["lon"] - b["lon"]) * kx, (a["lat"] - b["lat"]) * 110574)
near = np.array([[1 if (a in T and b in T and dist(T[a], T[b]) <= 1200) or a == b else 0 for b in classes] for a in classes])
m0 = view == 0; uf = files[m0]; uy = y[m0]
t1 = t3 = g1 = n = 0; per = np.zeros((len(classes), 2)); conf = np.zeros((len(classes), len(classes)), int)
hi = np.zeros(2); probs = []
for tr, te in StratifiedKFold(5, shuffle=True, random_state=0).split(uf, uy):
    trf = set(uf[tr]); tef = set(uf[te])
    mtr = np.array([f in trf for f in files]); mte = m0 & np.array([f in tef for f in files])
    clf = LogisticRegression(C=C, max_iter=300).fit(X[mtr], y[mtr])
    P = clf.predict_proba(X[mte]); yt = y[mte]; o = np.argsort(-P, 1)
    t1 += (o[:, 0] == yt).sum(); t3 += (o[:, :3] == yt[:, None]).any(1).sum(); n += len(yt)
    Pg = P * near[yt]; g1 += (Pg.argmax(1) == yt).sum()
    for a, b in zip(yt, o[:, 0]): conf[a, b] += 1; per[a, 1] += 1; per[a, 0] += a == b
    probs += [(P[i].max(), o[i, 0] == yt[i]) for i in range(len(yt))]
print("C=%g N=%d  top1 %.1f%%  top3 %.1f%%  с местом (1,2 км) %.1f%%" % (C, n, 100 * t1 / n, 100 * t3 / n, 100 * g1 / n))
pr = np.array(probs)
for th in (0.5, 0.7, 0.85):
    m = pr[:, 0] >= th; print("  уверенность ≥ %.2f: доля кадров %.0f%%, из них верно %.0f%%" % (th, 100 * m.mean(), 100 * pr[m, 1].mean()))
print("  по храмам: " + "  ".join("%s %.0f" % (c, 100 * a / b) for c, (a, b) in zip(classes, per)))
worst = sorted(((conf[a, b], classes[a], classes[b]) for a in range(len(classes)) for b in range(len(classes)) if a != b), reverse=True)[:8]
print("  чаще всего путает: " + "; ".join("%s→%s %d" % (a, b, k) for k, a, b in worst))
if "--save" in sys.argv:
    clf = LogisticRegression(C=C, max_iter=400).fit(X, y)
    W = clf.coef_.astype(np.float32); b = clf.intercept_.astype(np.float32)
    head = {"model": onnx_name, "dim": int(W.shape[1]), "classes": classes, "W": base64.b64encode(W.tobytes()).decode(), "b": [round(float(v), 5) for v in b],
            "cv": {"n": int(n), "top1": round(100 * t1 / n, 1), "top3": round(100 * t3 / n, 1), "withPlace": round(100 * g1 / n, 1)}}
    json.dump(head, open("../../model/head.json", "w"), separators=(",", ":"))
    print("head.json", len(json.dumps(head)) // 1024, "KB")
