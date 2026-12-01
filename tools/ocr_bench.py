# -*- coding: utf-8 -*-
"""OCR 模型对比脚本：mobile(默认 v3) / server(v5 det+rec) / hybrid(移动端 det + v5 rec)

用法:
    python tools/ocr_bench.py [图片数量] [模式1 模式2 ...]
指标:
    elapsed  单图耗时
    blocks   文本框数量
    names    左栏含「#」的名字块数量（应为 10）
    rows     名字块聚成的行数（应为 10）
    score    全部文本平均置信度
"""
import io
import os
import sys
import time
import statistics

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = os.path.join(ROOT, "ocr", "models")
DET_SERVER = os.path.join(MODELS, "ch_PP-OCRv5_det_server.onnx")
REC_SERVER = os.path.join(MODELS, "ch_PP-OCRv5_rec_server.onnx")


def build(mode):
    from rapidocr_onnxruntime import RapidOCR

    if mode == "mobile":
        return RapidOCR()
    if mode == "server":
        return RapidOCR(det_model_path=DET_SERVER, rec_model_path=REC_SERVER)
    if mode == "hybrid":
        return RapidOCR(rec_model_path=REC_SERVER)
    if mode == "recserver_detv4":
        return RapidOCR(det_model_path=DET_SERVER)
    raise ValueError(mode)


def measure(engine, path):
    from PIL import Image

    with Image.open(path) as im:
        w, h = im.size
    t0 = time.time()
    res, _ = engine(path)
    el = time.time() - t0
    res = res or []
    names, ys = 0, []
    for item in res:
        bbox, text, score = item[0], item[1], item[2]
        xs = [p[0] for p in bbox]
        cy = sum(p[1] for p in bbox) / 4.0
        if ("#" in text or "＃" in text) and sum(xs) / 4.0 < w * 0.55:
            names += 1
            ys.append(cy)
    ys.sort()
    rows = 1 if ys else 0
    for a, b in zip(ys, ys[1:]):
        if b - a > 18:
            rows += 1
    scores = [float(i[2]) for i in res]
    return {
        "elapsed": round(el, 2),
        "blocks": len(res),
        "names": names,
        "rows": rows,
        "score": round(statistics.mean(scores), 4) if scores else 0,
    }


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 4
    modes = sys.argv[2:] or ["mobile", "hybrid", "server"]
    imgs = [os.path.join(ROOT, "战绩图", f"{i}.png") for i in range(1, n + 1)]
    imgs = [p for p in imgs if os.path.exists(p)]

    for mode in modes:
        t0 = time.time()
        engine = build(mode)
        build_s = round(time.time() - t0, 2)
        print(f"\n===== {mode}  (加载 {build_s}s) =====")
        tot = {"elapsed": 0.0, "blocks": 0, "names": 0, "rows": 0}
        for p in imgs:
            m = measure(engine, p)
            print(
                f"  {os.path.basename(p):>7}  {m['elapsed']:>5.2f}s  blocks={m['blocks']:>3}  "
                f"names={m['names']:>2}  rows={m['rows']:>2}  score={m['score']:.3f}"
            )
            for k in tot:
                tot[k] += m[k]
        n_img = len(imgs)
        print(
            f"  合计 {n_img} 张：平均 {tot['elapsed']/n_img:.2f}s  "
            f"blocks/图={tot['blocks']/n_img:.1f}  names/图={tot['names']/n_img:.1f}  "
            f"rows/图={tot['rows']/n_img:.1f}"
        )


if __name__ == "__main__":
    main()
