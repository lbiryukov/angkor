import os as _os; _os.chdir(_os.path.dirname(_os.path.abspath(__file__)))  # пути ниже считаются от папки скрипта
"""Экспорт базовой модели в ONNX (вход input 1×3×224×224 → вектор признаков) и сверка с PyTorch. python3 export_onnx.py <модель> <файл.onnx>"""
import sys, numpy as np, torch, onnx, onnxruntime as ort
from embed import build
name, out = sys.argv[1], sys.argv[2]
m = build(name)
x = torch.randn(1, 3, 224, 224)
torch.onnx.export(m, x, out, input_names=["input"], output_names=["emb"], opset_version=17, dynamic_axes={"input": {0: "n"}, "emb": {0: "n"}}, dynamo=False)
onnx.checker.check_model(onnx.load(out))
s = ort.InferenceSession(out, providers=["CPUExecutionProvider"])
xs = torch.randn(3, 3, 224, 224)
with torch.no_grad(): a = m(xs).numpy()
b = s.run(None, {"input": xs.numpy()})[0]
print("shape", b.shape, "max abs diff", float(np.abs(a - b).max()), "cos", float((a * b).sum() / np.linalg.norm(a) / np.linalg.norm(b)))
import os; print("size MB", round(os.path.getsize(out) / 1e6, 2))
