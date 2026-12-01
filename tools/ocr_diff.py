# -*- coding: utf-8 -*-
"""对比两个 OCR 引擎在指定图上的差异：左栏名字行 + 只在某一侧出现的文本块

用法:
    python tools/ocr_diff.py 2.png [mobile|hybrid|server] [对比模式]
"""
import io
import os
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = os.path.join(ROOT, "ocr", "models")
REC_SERVER = os.path.join(MODELS, "ch_PP-OCRv5_rec_server.onnx")
DET_SERVER = os.path.join(MODELS, "ch_PP-OCRv5_det_server.onnx")


def build(mode):
    from rapidocr_onnxruntime import RapidOCR

    return {
        "mobile": lambda: RapidOCR(),
        "hybrid": lambda: RapidOCR(rec_model_path=REC_SERVER),
        "server": lambda: RapidOCR(det_model_path=DET_SERVER, rec_model_path=REC_SERVER),
    }[mode]()


def blocks(engine, path):
    from PIL import Image

    with Image.open(path) as im:
        w, h = im.size
    res, _ = engine(path)
    out = []
    for bbox, text, score in res or []:
        xs = [p[0] for p in bbox]
        ys = [p[1] for p in bbox]
        out.append(
            {
                "text": text,
                "score": float(score),
                "x": sum(xs) / 4,
                "y": sum(ys) / 4,
                "w": max(xs) - min(xs),
            }
        )
    return out, w, h


def main():
    name = sys.argv[1] if len(sys.argv) > 1 else "2.png"
    m1 = sys.argv[2] if len(sys.argv) > 2 else "mobile"
    m2 = sys.argv[3] if len(sys.argv) > 3 else "hybrid"
    path = os.path.join(ROOT, "战绩图", name)

    a, w, h = blocks(build(m1), path)
    b, _, _ = blocks(build(m2), path)

    for label, arr in ((m1, a), (m2, b)):
        left = sorted([x for x in arr if x["x"] < w * 0.55], key=lambda z: z["y"])
        print(f"\n--- {label} 左栏 {len(left)} 块 ---")
        for x in left:
            print(f"  y={x['y']:7.1f} x={x['x']:6.1f} s={x['score']:.3f}  {x['text']}")

    def key(t):
        return "".join(t.split())

    ka = {key(x["text"]): x for x in a}
    kb = {key(x["text"]): x for x in b}
    only_a = [x for k, x in ka.items() if k not in kb]
    only_b = [x for k, x in kb.items() if k not in ka]
    print(f"\n只在 {m1} 有 {len(only_a)} 块：")
    for x in sorted(only_a, key=lambda z: z["y"]):
        print(f"  y={x['y']:7.1f} s={x['score']:.3f}  {x['text']}")
    print(f"\n只在 {m2} 有 {len(only_b)} 块：")
    for x in sorted(only_b, key=lambda z: z["y"]):
        print(f"  y={x['y']:7.1f} s={x['score']:.3f}  {x['text']}")


if __name__ == "__main__":
    main()
