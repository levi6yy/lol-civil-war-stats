# -*- coding: utf-8 -*-
"""对比插眼单元格在不同预处理下的识别置信度（定位为何低分被丢弃）

用法: python tools/try-ward.py 2
"""
import io
import os
import sys

import numpy as np
from PIL import Image, ImageOps

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "ocr"))
from ocr_main import get_engine  # noqa: E402

n = sys.argv[1] if len(sys.argv) > 1 else "2"
path = os.path.join(ROOT, "战绩图", f"{n}.png")
im = Image.open(path).convert("RGB")

# 插眼列 x≈856，10 行；行中心参考 OCR 名字块
import json

cache = json.load(open(os.path.join(ROOT, "shots", "ocr-cache", f"{n}.json"), encoding="utf-8"))
names = [b for b in cache["blocks"] if "#" in b["text"] and b["x"] < cache["width"] * 0.55]
names.sort(key=lambda b: b["y"])
print(f"找到 {len(names)} 行")


def variants(box):
    crop = im.crop(box)
    out = {}
    # A: 现在的做法：直接放大 4 倍
    out["A_4x"] = np.array(crop.resize((crop.width * 4, crop.height * 4), Image.LANCZOS))[:, :, ::-1]
    # B: 灰度 + 自动对比 + 白底黑字 + 留白，再放大
    g = ImageOps.autocontrast(crop.convert("L"))
    arr = np.array(g)
    if arr.mean() < 110:  # 深色背景 → 反色
        arr = 255 - arr
    # 二值化，压掉背景渐变
    arr = np.where(arr > 120, 255, 0).astype(np.uint8)
    bw = Image.fromarray(arr).convert("RGB")
    bw = ImageOps.expand(bw, border=12, fill=(255, 255, 255))
    out["B_bw_pad"] = np.array(bw.resize((bw.width * 3, bw.height * 3), Image.LANCZOS))[:, :, ::-1]
    return out


engine = get_engine()
rec = engine.text_recognizer
for i, b in enumerate(names):
    box = (int(856 - 30), int(b["y"] - 14), int(856 + 30), int(b["y"] + 14))
    vs = variants(box)
    keys = list(vs)
    res, _ = rec([vs[k] for k in keys])
    line = " | ".join(f"{k}={r[0]!r}@{r[1]:.2f}" for k, r in zip(keys, res))
    print(f"  行{i + 1} {b['text'][:12]:<14} {line}")
