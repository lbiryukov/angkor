import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Считает признаки фото базовой моделью. python3 embed.py <модель> [aug]
Сохраняет emb_<модель>.npz: X (N×D), y (метки), files. С aug добавляет по 4 случайных кадрирования на фото (для обучения)."""
import sys, json, os, time, numpy as np, torch, torchvision as tv
from PIL import Image
torch.set_num_threads(2); torch.manual_seed(0)
name = sys.argv[1]; AUG = len(sys.argv) > 2
def build(name):
    if name == "mnv3l": m = tv.models.mobilenet_v3_large(weights="IMAGENET1K_V2"); m.classifier = torch.nn.Identity()
    elif name == "mnv3s": m = tv.models.mobilenet_v3_small(weights="IMAGENET1K_V1"); m.classifier = torch.nn.Identity()
    elif name == "effb0": m = tv.models.efficientnet_b0(weights="IMAGENET1K_V1"); m.classifier = torch.nn.Identity()
    elif name == "effb2": m = tv.models.efficientnet_b2(weights="IMAGENET1K_V1"); m.classifier = torch.nn.Identity()
    elif name == "effv2s": m = tv.models.efficientnet_v2_s(weights="IMAGENET1K_V1"); m.classifier = torch.nn.Identity()
    elif name == "regnet16": m = tv.models.regnet_y_1_6gf(weights="IMAGENET1K_V2"); m.fc = torch.nn.Identity()
    elif name == "regnet": m = tv.models.regnet_y_800mf(weights="IMAGENET1K_V2"); m.fc = torch.nn.Identity()
    elif name == "convnext": m = tv.models.convnext_tiny(weights="IMAGENET1K_V1"); m.classifier[2] = torch.nn.Identity()
    return m.eval()
MEAN = np.array([0.485, 0.456, 0.406], np.float32); STD = np.array([0.229, 0.224, 0.225], np.float32)
def prep(im, box):
    im = im.crop(box).resize((224, 224), Image.BILINEAR)
    a = (np.asarray(im, np.float32) / 255 - MEAN) / STD
    return a.transpose(2, 0, 1)
def center_box(w, h):   # квадрат по центру, 87,5% короткой стороны — как будет делать телефон
    s = min(w, h) * 0.875; return ((w - s) / 2, (h - s) / 2, (w + s) / 2, (h + s) / 2)
def rand_box(w, h, rng):
    s = min(w, h) * rng.uniform(0.55, 1.0); x = rng.uniform(0, w - s); y = rng.uniform(0, h - s); return (x, y, x + s, y + s)
if __name__ == "__main__":
    idx = json.load(open("index.json", encoding="utf-8")); files = sorted(idx)
    classes = sorted(set(v["temple"] for v in idx.values()))
    m = build(name); rng = np.random.default_rng(1)
    X, y, F, V = [], [], [], []; t0 = time.time(); batch = []; meta = []
    def flush():
        if not batch: return
        with torch.no_grad(): e = m(torch.from_numpy(np.stack(batch))).numpy()
        X.append(e); batch.clear()
    for k, f in enumerate(files):
        try: im = Image.open(f).convert("RGB")
        except Exception: continue
        w, h = im.size
        boxes = [center_box(w, h)] + ([rand_box(w, h, rng) for _ in range(4)] if AUG else [])
        for vi, b in enumerate(boxes):
            a = prep(im, b)
            if vi and rng.random() < 0.5: a = a[:, :, ::-1].copy()
            batch.append(a); y.append(classes.index(idx[f]["temple"])); F.append(f); V.append(vi)
        if len(batch) >= 40: flush()
        if k % 500 == 0: print(name, k, len(files), "%.0fs" % (time.time() - t0), flush=True)
    flush()
    X = np.concatenate(X)
    np.savez_compressed("emb_%s%s.npz" % (name, "_aug" if AUG else ""), X=X, y=np.array(y), files=np.array(F), view=np.array(V), classes=np.array(classes))
    print(name, X.shape, "%.0fs" % (time.time() - t0))
