"""用同局两张截图（基础+高阶）互相校验，估算头像识别准确率
用法：python tools/avatar_pairs.py
"""
import os
import sys
import glob
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'ocr'))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from avatar_test import imread_u, load_library, match_row
from avatar_batch import rows_from_blocks
from ocr_main import ocr_one


def run(img, rows, lib):
    out = {}
    for row in rows:
        res = match_row(img, row, lib)
        key = row['name'].split('#')[0].replace('＃', '')
        out[key] = (res[0][1], res[0][0], (res[1][1] if len(res) > 1 else '', res[0][0] - (res[1][0] if len(res) > 1 else 0)))
    return out


def main():
    folder = os.path.join(ROOT, '战绩图')
    files = sorted(glob.glob(os.path.join(folder, '*.png')),
                   key=lambda p: int(''.join(c for c in os.path.basename(p) if c.isdigit()) or 0))
    lib = load_library()
    pairs = [(files[i], files[i + 1]) for i in range(0, len(files) - 1, 2)]
    agree = disagree = 0
    bad = []
    for a, b in pairs:
        ia, ib = imread_u(a), imread_u(b)
        ra = run(ia, rows_from_blocks(ocr_one(a)), lib)
        rb = run(ib, rows_from_blocks(ocr_one(b)), lib)
        common = [k for k in ra if k in rb]
        same = [k for k in common if ra[k][0] == rb[k][0]]
        agree += len(same)
        disagree += len(common) - len(same)
        for k in common:
            if ra[k][0] != rb[k][0]:
                bad.append((os.path.basename(a), k, ra[k][0], round(ra[k][1], 3), rb[k][0], round(rb[k][1], 3), round(ra[k][2][1], 3), round(rb[k][2][1], 3)))
        print(f'{os.path.basename(a)}/{os.path.basename(b)}  共同 {len(common)} 行，一致 {len(same)}')
    total = agree + disagree
    print(f'\n两张图一致率：{agree}/{total} = {agree/total*100:.1f}%')
    if bad:
        print('\n不一致明细（图名 玩家 A图结果/分数 B图结果/分数 两图置信差）:')
        for x in bad:
            print('  ', x)


if __name__ == '__main__':
    main()
