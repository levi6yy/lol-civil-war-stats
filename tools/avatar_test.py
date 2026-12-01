"""
英雄头像识别实验（v3）：用 OCR 名字块定位行 → 多尺度模板匹配 → 掩码复核
用法：python tools/avatar_test.py "战绩图/1.png" "shots/out.png" "shots/ocr1.json"
"""
import os
import sys
import json
import glob
import numpy as np
import cv2

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, '英雄头像')
SIZE = 96
BADGE_W, BADGE_H = 0.44, 0.36


def imread_u(path, flags=cv2.IMREAD_COLOR):
    try:
        return cv2.imdecode(np.fromfile(path, dtype=np.uint8), flags)
    except Exception:
        return None


def build_mask():
    m = np.ones((SIZE, SIZE), np.float32)
    m[SIZE - int(SIZE * BADGE_H):, : int(SIZE * BADGE_W)] = 0
    return m


MASK = build_mask()


def load_library():
    items = []
    for p in sorted(glob.glob(os.path.join(LIB, '*.png'))):
        name = os.path.splitext(os.path.basename(p))[0]
        img = imread_u(p)
        if img is None:
            continue
        items.append((name, img))
    return items


def masked_ncc(a, b, mask):
    idx = mask > 0
    av = a[idx] - a[idx].mean()
    bv = b[idx] - b[idx].mean()
    den = np.sqrt((av * av).sum() * (bv * bv).sum())
    return float((av * bv).sum() / den) if den > 1e-6 else -1.0


def rows_from_ocr(ocr_json, img_w):
    data = json.load(open(ocr_json, encoding='utf-8'))
    res = data['results'][0]
    w, h = res['width'], res['height']
    names = [b for b in res['blocks'] if '#' in b['text'] or '＃' in b['text']]
    names = [b for b in names if b['x'] < w * 0.55]
    names.sort(key=lambda b: b['y'])
    ys = [b['y'] for b in names]
    import statistics
    pitch = statistics.median([ys[i + 1] - ys[i] for i in range(len(ys) - 1)]) if len(ys) > 2 else h * 0.073
    side = int(round(pitch * 0.75))
    return [{'cy': y, 'side': side, 'pitch': pitch, 'name': b['text']} for y, b in zip(ys, names)]


def match_row(img, row, lib, scales=(0.85, 0.92, 1.0, 1.08, 1.15, 1.25)):
    h, w = img.shape[:2]
    cy, side = row['cy'], row['side']
    pad_y = int(side * 0.5)
    y0 = max(0, int(cy - side / 2 - pad_y))
    y1 = min(h, int(cy + side / 2 + pad_y))
    x0 = max(0, int(w * 0.005))
    x1 = min(w, int(w * 0.005 + side * 2.4))
    roi = img[y0:y1, x0:x1]
    roi32 = roi.astype(np.float32)
    coarse = []
    for name, full in lib:
        best = (-2.0, None)
        for sc in scales:
            tw = max(10, int(round(side * sc)))
            if tw > roi.shape[0] or tw > roi.shape[1]:
                continue
            tpl = cv2.resize(full, (tw, tw), interpolation=cv2.INTER_AREA).astype(np.float32)
            r = cv2.matchTemplate(roi32, tpl, cv2.TM_CCOEFF_NORMED)
            _, mx, _, mloc = cv2.minMaxLoc(r)
            if mx > best[0]:
                best = (mx, (sc, tw, mloc))
        coarse.append((best[0], name, best[1]))
    coarse.sort(key=lambda t: t[0], reverse=True)

    refined = []
    for score, name, info in coarse[:5]:
        if info is None:
            refined.append((score, name, None))
            continue
        sc, tw, (mx, my) = info
        patch = roi[my:my + tw, mx:mx + tw]
        if patch.shape[0] < 6 or patch.shape[1] < 6:
            continue
        cand = cv2.resize(patch, (SIZE, SIZE), interpolation=cv2.INTER_AREA).astype(np.float32)
        tpl96 = cv2.resize(next(f for n, f in lib if n == name), (SIZE, SIZE), interpolation=cv2.INTER_AREA).astype(np.float32)
        refined.append((masked_ncc(cand, tpl96, MASK), name, (x0 + mx, y0 + my, tw)))
    refined.sort(key=lambda t: t[0], reverse=True)
    return refined


def main():
    target = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '战绩图', '1.png')
    out_path = sys.argv[2] if len(sys.argv) > 2 else ''
    ocr_json = sys.argv[3] if len(sys.argv) > 3 else ''
    lib = load_library()
    img = imread_u(target)
    if img is None:
        print('读取失败', target)
        return
    rows = rows_from_ocr(ocr_json, img.shape[1]) if ocr_json else []
    if not rows:
        print('没有行信息，请传 OCR JSON')
        return
    print('size', img.shape, 'templates', len(lib), 'rows', len(rows))
    canvas = img.copy()
    ok = 0
    for i, row in enumerate(rows):
        res = match_row(img, row, lib)
        top = res[0]
        second = res[1] if len(res) > 1 else (0, '', None)
        margin = top[0] - second[0]
        flag = 'OK' if (top[0] >= 0.78 and margin >= 0.05) else '??'
        ok += flag == 'OK'
        print(f'{i:2d} y={row["cy"]:6.1f} side={row["side"]:3d} {flag} {top[1]:<8s} {top[0]:.3f} '
              f'| 2nd {second[1]}:{second[0]:.3f} margin={margin:.3f} | OCR名={row["name"]}')
        box = top[2]
        if box:
            x, y, s = box
            cv2.rectangle(canvas, (x, y), (x + s, y + s), (0, 255, 0), 1)
            cv2.putText(canvas, f'{top[1]} {top[0]:.2f}', (x + s + 3, y + s // 2),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.42, (0, 255, 0), 1, cv2.LINE_AA)
    print(f'confident {ok}/{len(rows)}')
    if out_path:
        cv2.imencode('.png', canvas)[1].tofile(out_path)
        print('saved', out_path)


if __name__ == '__main__':
    main()
