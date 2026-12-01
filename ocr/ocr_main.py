# -*- coding: utf-8 -*-
"""
离线 OCR 子进程
用法:
    python ocr_main.py <img1> [img2] ...
    python ocr_main.py --json-out out.json <img1> ...
输出:
    stdout 打印 JSON: {"ok": true, "results": [{"path": str, "width": int, "height": int,
                                              "elapsed": float, "blocks": [{"text", "score", "bbox": [[x,y]x4]}]}]}
约束: 全程本地运行，不发起任何网络请求。
"""
import sys
import os
import io
import json
import time
import traceback

# 强制 UTF-8 输出，避免 Windows 控制台编码问题
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace")

# 关闭可能存在的遥测/网络行为
os.environ.setdefault("OMP_NUM_THREADS", "4")
os.environ.setdefault("FLAGS_use_mkldnn", "0")

_ENGINE = None

# 全角字符 → 半角（游戏字体偶尔被识别成全角数字）
_FULLWIDTH = {0x3000: 0x20}
for _c in range(0xFF01, 0xFF5F):
    _FULLWIDTH[_c] = _c - 0xFEE0


def normalize(text):
    return str(text).translate(_FULLWIDTH)


def _rec_model_path():
    """识别模型：优先用 server 版（PP-OCRv5 rec server，更准），找不到就回退内置 mobile 模型"""
    here = os.path.dirname(os.path.abspath(__file__))
    names = ["ch_PP-OCRv5_rec_server.onnx", "ch_PP-OCRv4_rec_server.onnx"]
    roots = [
        os.environ.get("CIVILWAR_OCR_MODELS", ""),
        os.path.join(here, "models"),
        os.path.join(os.path.dirname(here), "models"),
    ]
    for r in roots:
        if not r:
            continue
        for n in names:
            p = os.path.join(r, n)
            if os.path.isfile(p):
                return p
    return None


def get_engine():
    global _ENGINE
    if _ENGINE is None:
        from rapidocr_onnxruntime import RapidOCR

        rec = _rec_model_path()
        _ENGINE = RapidOCR(rec_model_path=rec) if rec else RapidOCR()
    return _ENGINE


def ocr_one(path):
    from PIL import Image

    t0 = time.time()
    with Image.open(path) as im:
        im.load()
        width, height = im.size

    engine = get_engine()
    result, _ = engine(path)
    blocks = []
    for item in result or []:
        # rapidocr 返回: [bbox(4点), text, score]
        bbox, text, score = item[0], item[1], item[2]
        boxes = [[float(p[0]), float(p[1])] for p in bbox]
        xs = [p[0] for p in boxes]
        ys = [p[1] for p in boxes]
        blocks.append(
            {
                "text": normalize(text),
                "score": float(score),
                "bbox": boxes,
                "x": sum(xs) / 4.0,
                "y": sum(ys) / 4.0,
                "left": min(xs),
                "right": max(xs),
                "top": min(ys),
                "bottom": max(ys),
                "height_px": max(ys) - min(ys),
            }
        )

    blocks.sort(key=lambda b: (round(b["y"] / 8), b["x"]))
    return {
        "path": path,
        "width": width,
        "height": height,
        "elapsed": round(time.time() - t0, 3),
        "blocks": blocks,
    }


def _cell_variants(crop):
    """同一个单元格给两种预处理：直接放大；以及二值化+留白。
    小字号数字（尤其单个数字）直接放大后置信度经常掉到 0.3 左右，
    两种预处理结果一致时就可以放心采用。"""
    import numpy as np
    from PIL import Image, ImageOps

    a = crop.resize((crop.width * 4, crop.height * 4), Image.LANCZOS)

    g = ImageOps.autocontrast(crop.convert("L"))
    arr = np.array(g)
    if arr.mean() < 110:  # 深色背景 -> 反色成白底黑字
        arr = 255 - arr
    arr = np.where(arr > 120, 255, 0).astype(np.uint8)
    bw = Image.fromarray(arr).convert("RGB")
    bw = ImageOps.expand(bw, border=12, fill=(255, 255, 255))
    b = bw.resize((bw.width * 3, bw.height * 3), Image.LANCZOS)

    return a, b


def ocr_rects(rects):
    """定点补识别：对主识别漏掉的小数字单元格做局部裁剪 + 放大 + 单行识别"""
    import numpy as np
    from PIL import Image

    engine = get_engine()
    recognizer = engine.text_recognizer
    imgs_a = []
    imgs_b = []
    metas = []
    cache = {}
    for r in rects:
        path = r["path"]
        if path not in cache:
            cache[path] = Image.open(path).convert("RGB")
            cache[path].load()
        im = cache[path]
        x, y, w, h = float(r["x"]), float(r["y"]), float(r["w"]), float(r["h"])
        box = (int(x - w / 2), int(y - h / 2), int(x + w / 2), int(y + h / 2))
        box = (
            max(0, box[0]),
            max(0, box[1]),
            min(im.width, box[2]),
            min(im.height, box[3]),
        )
        if box[2] - box[0] < 4 or box[3] - box[1] < 4:
            continue
        va, vb = _cell_variants(im.crop(box))
        imgs_a.append(np.array(va)[:, :, ::-1])  # RGB -> BGR
        imgs_b.append(np.array(vb)[:, :, ::-1])
        metas.append({"id": r.get("id"), "box": box})

    out = []
    if not metas:
        return out
    res_a, _ = recognizer(imgs_a)
    res_b, _ = recognizer(imgs_b)
    for meta, ra, rb in zip(metas, res_a or [], res_b or []):
        ta, sa = (normalize(ra[0]), float(ra[1])) if ra else ("", 0.0)
        tb, sb = (normalize(rb[0]), float(rb[1])) if rb else ("", 0.0)
        agree = bool(ta) and ta == tb
        if agree:
            text, score = ta, max(sa, sb)
        elif sa >= sb:
            text, score = ta, sa
        else:
            text, score = tb, sb
        out.append(
            {
                "id": meta["id"],
                "text": text,
                "score": score,
                "alt": tb if text == ta else ta,
                "agree": agree,
                "box": meta["box"],
            }
        )
    return out


def main():
    args = [a for a in sys.argv[1:]]
    json_out = None
    if "--json-out" in args:
        i = args.index("--json-out")
        json_out = args[i + 1]
        del args[i : i + 2]

    # 定点补识别模式
    if "--rects" in args:
        i = args.index("--rects")
        rect_path = args[i + 1]
        with open(rect_path, "r", encoding="utf-8") as f:
            rects = json.load(f)
        try:
            cells = ocr_rects(rects)
        except Exception as exc:  # noqa: BLE001
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
            return 2
        payload = {"ok": True, "cells": cells}
        text = json.dumps(payload, ensure_ascii=False)
        if json_out:
            with open(json_out, "w", encoding="utf-8") as f:
                f.write(text)
        print(text)
        return 0

    if not args:
        print(json.dumps({"ok": False, "error": "no image path"}, ensure_ascii=False))
        return 1

    try:
        results = [ocr_one(p) for p in args]
    except Exception as exc:  # noqa: BLE001
        print(
            json.dumps(
                {"ok": False, "error": str(exc), "trace": traceback.format_exc()},
                ensure_ascii=False,
            )
        )
        return 2

    payload = {"ok": True, "engine": "RapidOCR(ch_PP-OCRv4)", "results": results}
    text = json.dumps(payload, ensure_ascii=False)
    if json_out:
        with open(json_out, "w", encoding="utf-8") as f:
            f.write(text)
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
