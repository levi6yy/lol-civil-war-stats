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


_WARD_OFFSETS = (-8, -4, 0, 4, 8)
_WARD_WIDTHS = (44, 56, 68)


def _digits_of(text):
    """只留数字：OCR 常带出全角数字、货币符号或标点，插眼列只可能是 0~99 的整数"""
    t = normalize(str(text or ""))
    return "".join(ch for ch in t if ch.isdigit())


def ocr_ward_cells(rects):
    """插眼列专用：单个数字（尤其 8/9）在原图里又小又暗，整图检测和单次裁剪识别经常漏。
    这里对每个单元格做多种偏移/宽度/放大预处理，识别结果按票数+置信度投票。
    """
    import numpy as np
    from PIL import Image, ImageOps

    engine = get_engine()
    recognizer = engine.text_recognizer
    cache = {}
    jobs = []
    metas = []
    boxes = {}
    for r in rects:
        path = r.get("path")
        if path not in cache:
            cache[path] = Image.open(path).convert("RGB")
            cache[path].load()
        im = cache[path]
        cx, cy = float(r["x"]), float(r["y"])
        for dx in _WARD_OFFSETS:
            for w in _WARD_WIDTHS:
                box = (
                    max(0, int(cx + dx - w / 2)),
                    max(0, int(cy - 13)),
                    min(im.width, int(cx + dx + w / 2)),
                    min(im.height, int(cy + 13)),
                )
                if box[2] - box[0] < 8 or box[3] - box[1] < 8:
                    continue
                crop = im.crop(box)
                a = crop.resize((crop.width * 6, crop.height * 6), Image.LANCZOS)
                c = (
                    ImageOps.autocontrast(crop.convert("L"))
                    .resize((crop.width * 8, crop.height * 8), Image.LANCZOS)
                    .convert("RGB")
                )
                jobs.append(np.array(a)[:, :, ::-1])
                metas.append(r.get("id"))
                jobs.append(np.array(c)[:, :, ::-1])
                metas.append(r.get("id"))
                boxes[r.get("id")] = box

    if not jobs:
        return []
    res, _ = recognizer(jobs)
    votes = {}
    for idx, item in enumerate(res or []):
        cid = metas[idx] if idx < len(metas) else None
        if cid is None or not item:
            continue
        text, score = _digits_of(item[0]), float(item[1])
        if not text or len(text) > 2 or int(text) > 99:
            continue
        votes.setdefault(cid, []).append((text, score))

    out = []
    for r in rects:
        cid = r.get("id")
        vs = votes.get(cid) or []
        if not vs:
            continue
        weight = {}
        count = {}
        for text, score in vs:
            weight[text] = weight.get(text, 0.0) + score
            count[text] = count.get(text, 0) + 1
        ranked = sorted(weight.items(), key=lambda kv: (-kv[1], -count[kv[0]]))
        best, best_w = ranked[0]
        second_w = ranked[1][1] if len(ranked) > 1 else 0.0
        total_w = sum(weight.values()) or 1.0
        share = best_w / total_w
        # 票数过半且明显领先才采信，避免猜错
        if count[best] < 3 or share < 0.5 or best_w <= second_w * 1.5:
            continue
        out.append(
            {
                "id": cid,
                "text": best,
                "score": round(best_w / max(1, count[best]), 3),
                "alt": ranked[1][0] if len(ranked) > 1 else "",
                "agree": share >= 0.5,
                "votes": count[best],
                "share": round(share, 3),
                "box": list(boxes.get(cid, (0, 0, 0, 0))),
            }
        )
    return out


def ocr_rects(rects):
    """定点补识别：对主识别漏掉的小数字单元格做局部裁剪 + 放大 + 单行识别"""
    import numpy as np
    from PIL import Image

    wardship = [r for r in (rects or []) if r.get("key") == "ward"]
    others = [r for r in (rects or []) if r.get("key") != "ward"]
    rects = others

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
        return ocr_ward_cells(wardship)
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
    out.extend(ocr_ward_cells(wardship))
    return out


def main():
    args = [a for a in sys.argv[1:]]
    json_out = None
    if "--json-out" in args:
        i = args.index("--json-out")
        json_out = args[i + 1]
        del args[i : i + 2]

    # 预热模式：只加载 OCR 引擎，供服务端启动时调用
    if "--warmup" in args:
        try:
            get_engine()
            print(json.dumps({"ok": True, "warmup": True}, ensure_ascii=False))
            return 0
        except Exception as exc:  # noqa: BLE001
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
            return 2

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
