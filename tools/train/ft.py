import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Дообучение последних блоков EfficientNet-B0 на кэше промежуточных признаков.
python3 ft.py cache            — посчитать кэш (выход features[:6]) для центрального кадра и 4 случайных
python3 ft.py split [эпох]     — обучить на 80%, проверить на 20%; печатает точность по эпохам
python3 ft.py full <эпох>      — обучить на всех, сохранить веса tail.pt и head"""
import sys, json, time, math, numpy as np, torch, torchvision as tv, torch.nn as nn
from PIL import Image
from embed import prep, center_box, rand_box
torch.set_num_threads(2); torch.manual_seed(0)
mode = sys.argv[1]
idx = json.load(open("index.json", encoding="utf-8")); files = sorted(idx)
classes = sorted(set(v["temple"] for v in idx.values()))
net = tv.models.efficientnet_b0(weights="IMAGENET1K_V1").eval()
stem = net.features[:6]; tail = nn.Sequential(net.features[6:], net.avgpool, nn.Flatten())
NV = 5
if mode == "cache":
    rng = np.random.default_rng(7); N = len(files)
    mm = np.lib.format.open_memmap("cache_f6.npy", mode="w+", dtype=np.float16, shape=(N * NV, 112, 14, 14))
    y = np.zeros(N * NV, np.int16); ok = np.zeros(N, bool); t0 = time.time(); batch = []; pos = []
    def flush():
        if not batch: return
        with torch.no_grad(): e = stem(torch.from_numpy(np.stack(batch))).numpy()
        for k, p in enumerate(pos): mm[p] = e[k]
        batch.clear(); pos.clear()
    for i, f in enumerate(files):
        try: im = Image.open(f).convert("RGB")
        except Exception: continue
        ok[i] = True; w, h = im.size
        for v, b in enumerate([center_box(w, h)] + [rand_box(w, h, rng) for _ in range(NV - 1)]):
            a = prep(im, b)
            if v and rng.random() < 0.5: a = a[:, :, ::-1].copy()
            batch.append(a); pos.append(i * NV + v); y[i * NV + v] = classes.index(idx[f]["temple"])
        if len(batch) >= 40: flush()
        if i % 500 == 0: print("cache", i, N, "%.0fs" % (time.time() - t0), flush=True)
    flush(); mm.flush(); np.savez("cache_meta.npz", y=y, ok=ok); print("cache done %.0fs" % (time.time() - t0))
    sys.exit()
meta = np.load("cache_meta.npz"); Y = meta["y"].astype(np.int64); ok = meta["ok"]
C = np.load("cache_f6.npy", mmap_mode="r"); N = len(files)
from sklearn.model_selection import train_test_split
img = np.arange(N)[ok]; yi = Y[img * NV]
if mode == "split": tr, te = train_test_split(img, test_size=0.2, stratify=yi, random_state=0)
else: tr, te = img, img[:0]
EP = int(sys.argv[2]) if len(sys.argv) > 2 else 6
head = nn.Sequential(nn.Dropout(0.3), nn.Linear(1280, len(classes)))
for m in tail.modules():
    if isinstance(m, nn.BatchNorm2d): m.eval(); m.weight.requires_grad_(False); m.bias.requires_grad_(False)
params = [p for p in tail.parameters() if p.requires_grad]
opt = torch.optim.AdamW([{"params": params, "lr": 2e-4}, {"params": head.parameters(), "lr": 2e-3}], weight_decay=0.05)
tr_views = np.concatenate([tr * NV + v for v in range(NV)]); BS = 48; steps = EP * math.ceil(len(tr_views) / BS)
sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=[2e-4, 2e-3], total_steps=steps, pct_start=0.15)
lossf = nn.CrossEntropyLoss(label_smoothing=0.1)
def evaluate():
    if not len(te): return None
    tail.eval(); head.eval(); P = []
    with torch.no_grad():
        for k in range(0, len(te), 128):
            ii = np.sort(te[k:k + 128] * NV); P.append(torch.softmax(head(tail(torch.from_numpy(np.asarray(C[ii], np.float32)))), 1).numpy())
    P = np.concatenate(P); yt = Y[np.sort(te) * NV]
    # порядок: te отсортирован по блокам; пересоберём метки в том же порядке
    yt = np.concatenate([Y[np.sort(te[k:k + 128] * NV)] for k in range(0, len(te), 128)])
    o = np.argsort(-P, 1); return 100 * (o[:, 0] == yt).mean(), 100 * (o[:, :3] == yt[:, None]).any(1).mean()
rng = np.random.default_rng(0); t0 = time.time(); step = 0
print("mode", mode, "train imgs", len(tr), "test imgs", len(te), "epochs", EP, flush=True)
for ep in range(EP):
    head.train()   # tail остаётся в eval: BatchNorm заморожен, dropout/stochastic depth выключены
    perm = rng.permutation(tr_views); tl = 0; nb = 0
    for k in range(0, len(perm), BS):
        ii = np.sort(perm[k:k + BS]); x = torch.from_numpy(np.asarray(C[ii], np.float32)); yb = torch.from_numpy(Y[ii])
        loss = lossf(head(tail(x)), yb); opt.zero_grad(); loss.backward(); opt.step(); sched.step(); tl += loss.item(); nb += 1; step += 1
        if nb % 60 == 0: print("  ep %d step %d/%d loss %.3f %.0fs" % (ep, step, steps, tl / nb, time.time() - t0), flush=True)
    print("epoch %d loss %.3f  test %s  %.0fs" % (ep, tl / nb, evaluate(), time.time() - t0), flush=True)
if mode == "split":
    tail.eval(); head.eval(); P = []; yt = []
    with torch.no_grad():
        for k in range(0, len(te), 128):
            ii = np.sort(te[k:k + 128] * NV); P.append(torch.softmax(head(tail(torch.from_numpy(np.asarray(C[ii], np.float32)))), 1).numpy()); yt.append(Y[ii])
    np.savez("ft_split_pred.npz", P=np.concatenate(P), y=np.concatenate(yt), classes=np.array(classes))
if mode == "full":
    torch.save({"tail": net.features[6:].state_dict(), "head": head[1].state_dict(), "classes": classes}, "ft_full.pt"); print("saved ft_full.pt")
