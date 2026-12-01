"""批量评估：对「战绩图」下所有截图跑 OCR + 头像匹配，统计分数分布与同局重复
用法：python tools/avatar_batch.py [截图目录]
"""
import os
import sys
import glob
import json
import numpy as np
import cv2

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'ocr'))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from avatar_test import imread_u, load_library, match_row, masked_ncc, SIZE, MASK
from ocr_main import ocr_one


def rows_from_blocks(res):
    w, h = res['width'], res['height']
    names = [b for b in res['blocks'] if ('#' in b['text'] or '＃' in b['text']) and b['x'] < w * 0.55]
    names.sort(key=lambda b: b['y'])
    if len(names) < 4:
        return []
    ys = [b['y'] for b in names]
    diffs = sorted(ys[i + 1] - ys[i] for i in range(len(ys) - 1))
    pitch = diffs[len(diffs) // 2]
    side = int(round(pitch * 0.75))
    return [{'cy': y, 'side': side, 'name': b['text']} for y, b in zip(ys, names)]


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, '战绩图')
    files = sorted(glob.glob(os.path.join(folder, '*.png')),
                   key=lambda p: int(''.join(c for c in os.path.basename(p) if c.isdigit()) or 0))
    lib = load_library()
    scores, margins, rows_per_img = [], [], []
    dup_imgs = 0
    low_conf = 0
    total = 0
    for f in files:
        img = imread_u(f)
        if img is None:
            continue
        r = ocr_one(f)
        rows = rows_from_blocks(r)
        if not rows:
            print(os.path.basename(f), 'no rows')
            continue
        names = []
        for row in rows:
            res = match_row(img, row, lib)
            top = res[0]
            second = res[1][0] if len(res) > 1 else 0
            scores.append(top[0])
            margins.append(top[0] - second)
            names.append(top[1])
            total += 1
            if top[0] < 0.6 or (top[0] - second) < 0.05:
                low_conf += 1
        rows_per_img.append(len(rows))
        dups = len(names) - len(set(names))
        if dups:
            dup_imgs += 1
        print(f"{os.path.basename(f):>8s} rows={len(rows):2d} dup={dups} " + ' '.join(names))
    s = np.array(scores)
    m = np.array(margins)
    print('\n--- 汇总 ---')
    print(f'截图 {len(rows_per_img)} 张，选手行 {total} 个，平均每张 {np.mean(rows_per_img):.1f} 行')
    print(f'分数：p10={np.percentile(s,10):.3f} p50={np.median(s):.3f} p90={np.percentile(s,90):.3f} min={s.min():.3f}')
    print(f'与第二名差距：p10={np.percentile(m,10):.3f} p50={np.median(m):.3f}')
    print(f'低置信（<0.60 或差距<0.05）：{low_conf}/{total} = {low_conf/total*100:.1f}%')
    print(f'出现同局重复英雄的截图：{dup_imgs}/{len(rows_per_img)}')


if __name__ == '__main__':
    main()
