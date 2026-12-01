"""头像识别评估（带 OCR 缓存，方便调参）
用法：python tools/avatar_eval.py [--save-sheets]
输出：每局两图一致率、低置信比例
"""
import os
import sys
import glob
import json
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'ocr'))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from avatar_test import imread_u
from ocr_main import ocr_one

CACHE = os.path.join(ROOT, 'shots', 'ocr-cache')
os.makedirs(CACHE, exist_ok=True)


def ocr_cached(path):
    key = os.path.splitext(os.path.basename(path))[0]
    f = os.path.join(CACHE, key + '.json')
    if os.path.exists(f):
        return json.load(open(f, encoding='utf-8'))
    r = ocr_one(path)
    json.dump(r, open(f, 'w', encoding='utf-8'), ensure_ascii=False)
    return r


def rows_from_blocks(res):
    w, h = res['width'], res['height']
    names = [b for b in res['blocks'] if ('#' in b['text'] or '＃' in b['text']) and b['x'] < w * 0.55]
    names.sort(key=lambda b: b['y'])
    if len(names) < 4:
        return []
    ys = [b['y'] for b in names]
    diffs = sorted(ys[i + 1] - ys[i] for i in range(len(ys) - 1))
    pitch = diffs[len(diffs) // 2]
    side = int(round(pitch * 0.78))
    return [{'name': b['text'], 'y': y, 'side': side} for y, b in zip(ys, names)]


def main():
    import avatar_match as am
    lib = am.Library(os.path.join(ROOT, '英雄头像'))
    files = sorted(glob.glob(os.path.join(ROOT, '战绩图', '*.png')),
                   key=lambda p: int(''.join(c for c in os.path.basename(p) if c.isdigit()) or 0))
    pairs = [(files[i], files[i + 1]) for i in range(0, len(files) - 1, 2)]
    agree = total = 0
    low = 0
    rows_all = 0
    conf_total = conf_agree = 0
    detail = []
    for a, b in pairs:
        res = {}
        for f in (a, b):
            img = imread_u(f)
            rows = rows_from_blocks(ocr_cached(f))
            got = {}
            for row in rows:
                cands = am.match_row(img, row, lib)
                if not cands:
                    continue
                top = cands[0]
                sec = cands[1][0] if len(cands) > 1 else 0
                got[row['name'].split('#')[0]] = (top[1], top[0], top[0] - sec)
                detail.append((os.path.basename(f), row['name'], top[1], round(top[0], 3), round(top[0] - sec, 3)))
                rows_all += 1
                if top[0] < 0.6 or top[0] - sec < 0.05:
                    low += 1
            res[f] = got
        common = [k for k in res[a] if k in res[b]]
        same = [k for k in common if res[a][k][0] == res[b][k][0]]
        agree += len(same)
        total += len(common)
        for k in common:
            ca, cb = res[a][k], res[b][k]
            confident = (ca[1] >= 0.65 and ca[2] >= 0.06) or (cb[1] >= 0.65 and cb[2] >= 0.06) \
                or (ca[0] == cb[0] and ca[1] >= 0.55)
            if confident:
                conf_total += 1
                conf_agree += ca[0] == cb[0]
        if len(same) != len(common):
            for k in common:
                if res[a][k][0] != res[b][k][0]:
                    print('  不一致', os.path.basename(a), k, res[a][k], res[b][k])
    print(f'两图一致 {agree}/{total} = {agree/total*100:.1f}%')
    print(f'其中判定为"可信"的行 {conf_total}，一致率 {conf_agree}/{conf_total} = '
          f'{(conf_agree/conf_total*100 if conf_total else 0):.1f}%')
    print(f'低置信 {low}/{rows_all} = {low/rows_all*100:.1f}%')
    s = np.array([d[3] for d in detail])
    m = np.array([d[4] for d in detail])
    print(f'分数 p10={np.percentile(s,10):.3f} p50={np.median(s):.3f} p90={np.percentile(s,90):.3f}')
    print(f'差距 p10={np.percentile(m,10):.3f} p50={np.median(m):.3f}')


if __name__ == '__main__':
    main()
