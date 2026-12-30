import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Экспорт дообученной сети: ONNX (вход input → признаки 1280) и head.json (W, b, norm=false). Сверка с PyTorch на реальных фото."""
import os, sys, json, base64, numpy as np, torch, torchvision as tv, onnx, onnxruntime as ort
from PIL import Image
from embed import prep, center_box
ck = torch.load("ft_full.pt", map_location="cpu"); classes = ck["classes"]
net = tv.models.efficientnet_b0(weights="IMAGENET1K_V1").eval()
net.features[6:].load_state_dict(ck["tail"]); net.classifier = torch.nn.Identity(); net.eval()
out = "../../model/" + sys.argv[1]
torch.onnx.export(net, torch.randn(1, 3, 224, 224), out, input_names=["input"], output_names=["emb"], opset_version=17, dynamic_axes={"input": {0: "n"}, "emb": {0: "n"}}, dynamo=False)
onnx.checker.check_model(onnx.load(out))
W = ck["head"]["weight"].numpy().astype(np.float32); b = ck["head"]["bias"].numpy().astype(np.float32)
cv = json.load(open("ft_cv.json")) if len(sys.argv) > 2 else {}
head = {"model": sys.argv[1], "dim": int(W.shape[1]), "norm": False, "classes": classes, "W": base64.b64encode(W.tobytes()).decode(), "b": [round(float(v), 5) for v in b], "cv": cv}
json.dump(head, open("../../model/head.json", "w"), separators=(",", ":"))
s = ort.InferenceSession(out, providers=["CPUExecutionProvider"])
idx = json.load(open("index.json", encoding="utf-8")); pick = {}
for f, v in sorted(idx.items()):   # по одному имеющемуся на диске снимку для шести храмов
    if v["temple"] not in pick and os.path.exists(f) and len(pick) < 6: pick[v["temple"]] = f
for t, f in pick.items():
    im = Image.open(f).convert("RGB"); x = prep(im, center_box(*im.size))[None]
    with torch.no_grad(): e1 = net(torch.from_numpy(x)).numpy()
    e2 = s.run(None, {"input": x})[0]; lg = e2 @ W.T + b; p = np.exp(lg - lg.max()); p /= p.sum(); k = int(p.argmax())
    print("%-14s → %-14s %.2f   diff %.1e" % (t, classes[k], p[0, k] if p.ndim == 2 else p[k], float(np.abs(e1 - e2).max())))
import os; print("onnx MB", round(os.path.getsize(out) / 1e6, 2))
