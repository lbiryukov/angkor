import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Перекрёстная проверка: логистическая регрессия на признаках, 5 блоков. Только центральные кадры на проверке."""
import sys, numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import normalize
for fn in sys.argv[1:]:
    d = np.load(fn, allow_pickle=True); X, y, view, files, classes = d["X"], d["y"], d["view"], d["files"], d["classes"]
    X = normalize(X)
    base = view == 0; uf = files[base]; uy = y[base]
    top1 = top3 = n = 0; per = np.zeros((len(classes), 2))
    for tr, te in StratifiedKFold(5, shuffle=True, random_state=0).split(uf, uy):
        trf = set(uf[tr]); tef = set(uf[te])
        mtr = np.array([f in trf for f in files]); mte = base & np.array([f in tef for f in files])
        clf = LogisticRegression(C=20, max_iter=400).fit(X[mtr], y[mtr])
        P = clf.predict_proba(X[mte]); yt = y[mte]; order = np.argsort(-P, 1)
        top1 += (order[:, 0] == yt).sum(); top3 += (order[:, :3] == yt[:, None]).any(1).sum(); n += len(yt)
        for c in range(len(classes)): per[c, 0] += ((order[:, 0] == yt) & (yt == c)).sum(); per[c, 1] += (yt == c).sum()
    print("%s D=%d N=%d  top1 %.1f%%  top3 %.1f%%" % (fn, X.shape[1], n, 100 * top1 / n, 100 * top3 / n))
    print("   " + "  ".join("%s %.0f" % (c[:10], 100 * a / b) for c, (a, b) in zip(classes, per)))
