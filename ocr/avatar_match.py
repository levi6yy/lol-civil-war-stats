"""
英雄头像识别（生产版）

用法：
    python ocr/avatar_match.py --lib "C:/.../英雄头像" --input req.json

req.json:
{
  "images": [
    {"path": "C:/.../base.png", "rows": [{"name": "dyuzz#25468", "y": 183, "side": 52}, ...]},
    {"path": "C:/.../adv.png",  "rows": [...]}
  ]
}

输出（stdout，UTF-8）:
{"ok": true, "elapsed": 0.8, "images": [[{"name":..,"champion":..,"score":..,"margin":..,
  "box":[x,y,w,h],"top3":[{"name":..,"score":..}]}], ...]}

算法：OCR 名字块给出行中心 → 局部窗口多尺度模板匹配（TM_CCOEFF_NORMED）定位 →
按通道 z 归一化后在掩码区域（挖掉左下角 MVP/等级徽标）算相关 → 同一局内不允许重复英雄
（仅在高分候选内做一次冲突消解）。
"""
import os
import sys
import io
import json
import glob
import time
import numpy as np
import cv2

# Windows 下 stdout 默认跟随系统代码页（cp936），Node 那边按 UTF-8 解码会变成乱码，
# 这里强制 UTF-8，保证英雄名/选手名直接可读
try:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')
except Exception:
    pass

SIZE = 96
COARSE = 40
BADGE_W, BADGE_H = 0.50, 0.40
SCALES = (0.92, 0.98, 1.04, 1.10, 1.16)
TOP_K = 16


def imread_u(path, flags=cv2.IMREAD_COLOR):
    try:
        return cv2.imdecode(np.fromfile(path, dtype=np.uint8), flags)
    except Exception:
        return None


def build_mask():
    m = np.ones((SIZE, SIZE), np.float32)
    m[SIZE - int(SIZE * BADGE_H):, : int(SIZE * BADGE_W)] = 0
    # 去掉外圈 2px 描边
    m[:2, :] = 0
    m[-2:, :] = 0
    m[:, :2] = 0
    m[:, -2:] = 0
    return m


MASK = build_mask()


class Library:
    def __init__(self, folder):
        self.folder = folder
        self.items = []          # [(name, img)]
        self.cache = {}          # size -> dict(name -> resized float32)
        for p in sorted(glob.glob(os.path.join(folder, '*.png'))):
            img = imread_u(p)
            if img is None:
                continue
            name = os.path.splitext(os.path.basename(p))[0]
            self.items.append((name, img))
        self.names = [n for n, _ in self.items]

    def at(self, size):
        if size in self.cache:
            return self.cache[size]
        table = {}
        for name, img in self.items:
            table[name] = cv2.resize(img, (size, size), interpolation=cv2.INTER_AREA).astype(np.float32)
        self.cache[size] = table
        return table

    def at96(self):
        return self.at(SIZE)


def znorm(patch, mask):
    """按通道 z 归一化，返回 (x-mean)/std 的向量和掩码"""
    f = patch.astype(np.float32)
    idx = mask > 0
    out = np.zeros_like(f)
    for c in range(f.shape[2]):
        ch = f[:, :, c]
        mu = ch[idx].mean()
        sd = ch[idx].std() + 1e-6
        out[:, :, c] = (ch - mu) / sd
    return out


def ncc(a, b, mask):
    idx = mask > 0
    av, bv = a[idx], b[idx]
    den = np.sqrt((av * av).sum() * (bv * bv).sum())
    return float((av * bv).sum() / den) if den > 1e-6 else -1.0


def match_row(img, row, lib):
    """单行匹配：先小图粗筛（便宜），再在原图窗口里精修（准），最后掩码复核"""
    h, w = img.shape[:2]
    cy = float(row['y'])
    side = int(row['side']) if row.get('side') else int(round(w * 0.0475))
    pad = max(6, int(side * 0.45))
    y0 = max(0, int(cy - side / 2 - pad))
    y1 = min(h, int(cy + side / 2 + pad))
    x0 = max(0, int(w * 0.004))
    x1 = min(w, int(w * 0.004 + side * 2.6))
    if y1 - y0 < 8 or x1 - x0 < 8:
        return []
    roi = img[y0:y1, x0:x1]
    roi32 = roi.astype(np.float32)

    # ---- 粗筛：ROI 缩到很小，模板同尺寸，只做一次 ----
    scale_c = COARSE / float(side)
    small = cv2.resize(roi, (max(8, int(roi.shape[1] * scale_c)), max(8, int(roi.shape[0] * scale_c))),
                       interpolation=cv2.INTER_AREA).astype(np.float32)
    table_c = lib.at(COARSE)
    coarse = []
    for name in lib.names:
        tpl = table_c[name]
        if tpl.shape[0] > small.shape[0] or tpl.shape[1] > small.shape[1]:
            continue
        r = cv2.matchTemplate(small, tpl, cv2.TM_CCOEFF_NORMED)
        _, mx, _, _ = cv2.minMaxLoc(r)
        coarse.append((mx, name))
    if not coarse:
        return []
    coarse.sort(key=lambda t: t[0], reverse=True)
    picked = coarse[:TOP_K]

    # ---- 精修：原图窗口里按几档尺度找最佳位置 ----
    fine = []
    for score, name in picked:
        best = (-2.0, None)
        for sc in SCALES:
            tw = int(round(side * sc))
            if tw < 10 or tw > roi.shape[0] or tw > roi.shape[1]:
                continue
            table = lib.at(tw)
            r = cv2.matchTemplate(roi32, table[name], cv2.TM_CCOEFF_NORMED)
            _, mx, _, mloc = cv2.minMaxLoc(r)
            if mx > best[0]:
                best = (mx, (sc, tw, mloc))
        if best[1] is not None:
            fine.append((best[0], name, best[1]))
    fine.sort(key=lambda t: t[0], reverse=True)

    t96 = lib.at96()
    refined = []
    for score, name, (sc, tw, (mx, my)) in fine[:6]:
        patch = roi[my:my + tw, mx:mx + tw]
        if patch.shape[0] < 8 or patch.shape[1] < 8:
            continue
        cand = cv2.resize(patch, (SIZE, SIZE), interpolation=cv2.INTER_AREA)
        s = ncc(znorm(cand, MASK), znorm(t96[name], MASK), MASK)
        refined.append((s, name, [int(x0 + mx), int(y0 + my), int(tw), int(tw)], score))
    refined.sort(key=lambda t: t[0], reverse=True)
    return refined


def resolve_conflicts(results):
    """同一张图里出现重复英雄：分数接近时用次优候选换掉分数较低的那个"""
    by_champ = {}
    for i, r in enumerate(results):
        if not r['top3']:
            continue
        by_champ.setdefault(r['champion'], []).append(i)
    for champ, idxs in by_champ.items():
        if len(idxs) < 2:
            continue
        idxs.sort(key=lambda i: results[i]['score'] - results[i]['margin'], reverse=True)
        for i in idxs[1:]:
            r = results[i]
            for cand in r['top3'][1:]:
                if cand['name'] not in {x['champion'] for x in results}:
                    r['champion'] = cand['name']
                    r['score'] = cand['score']
                    r['margin'] = cand['score'] - (r['top3'][0]['score'] if r['top3'] else 0)
                    r['swapped'] = True
                    break
    return results


def main():
    args = sys.argv[1:]
    lib_dir = None
    inp = None
    i = 0
    while i < len(args):
        if args[i] == '--lib':
            lib_dir = args[i + 1]
            i += 2
        elif args[i] == '--input':
            inp = args[i + 1]
            i += 2
        else:
            i += 1
    if not lib_dir or not inp:
        print(json.dumps({'ok': False, 'error': '缺少 --lib 或 --input'}, ensure_ascii=False))
        return
    if os.path.isfile(inp):
        req = json.load(open(inp, encoding='utf-8'))
    else:
        req = json.loads(inp)

    t0 = time.time()
    lib = Library(lib_dir)
    if not lib.items:
        print(json.dumps({'ok': False, 'error': '头像库为空: ' + lib_dir}, ensure_ascii=False))
        return

    out = []
    for image in req.get('images', []):
        img = imread_u(image['path'])
        if img is None:
            out.append([])
            continue
        rows = image.get('rows') or []
        res = []
        for row in rows:
            cands = match_row(img, row, lib)
            if not cands:
                res.append({'name': row.get('name', ''), 'champion': None, 'score': 0,
                            'margin': 0, 'box': None, 'top3': []})
                continue
            top = cands[0]
            second = cands[1][0] if len(cands) > 1 else 0.0
            res.append({
                'name': row.get('name', ''),
                'champion': top[1],
                'score': round(top[0], 4),
                'margin': round(top[0] - second, 4),
                'box': top[2],
                'top3': [{'name': c[1], 'score': round(c[0], 4)} for c in cands[:3]],
                'coarse': round(top[3], 4)
            })
        out.append(resolve_conflicts(res))

    print(json.dumps({'ok': True, 'elapsed': round(time.time() - t0, 2),
                      'lib': len(lib.items), 'images': out}, ensure_ascii=False))


if __name__ == '__main__':
    main()

