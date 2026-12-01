# -*- coding: utf-8 -*-
"""打印指定截图顶部区域（比分/击杀）的 OCR 文本块，用来核对胜方/败方顺序"""
import io
import json
import os
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
names = sys.argv[1:] or ["1", "15", "23"]
for n in names:
    f = os.path.join(ROOT, "shots", "ocr-cache", f"{n}.json")
    d = json.load(open(f, encoding="utf-8"))
    w, h = d["width"], d["height"]
    print(f"== {n}.png  {w}x{h}")
    for b in sorted([b for b in d["blocks"] if b["y"] < 140], key=lambda x: (x["y"], x["x"])):
        print(f"   y={b['y']:6.1f} x={b['x']:6.1f} {b['text']}")
