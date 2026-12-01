"""生成对比图：每行 = 截图头像 | 第1候选 | 第2候选 | 第3候选，便于人工核对
用法：python tools/avatar_sheet.py "战绩图/1.png" "shots/ocr1.json" "shots/sheet-1.png"
"""
import os
import sys
import numpy as np
import cv2
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, '英雄头像')
SIZE = 96
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from avatar_test import imread_u, load_library, rows_from_ocr, match_row

FONT = 'C:/Windows/Fonts/msyh.ttc'
font = ImageFont.truetype(FONT, 13)
font_s = ImageFont.truetype(FONT, 11)


def main():
    target, ocr_json, out = sys.argv[1], sys.argv[2], sys.argv[3]
    lib = load_library()
    img = imread_u(target)
    rows = rows_from_ocr(ocr_json, img.shape[1])
    cell, pad = 96, 10
    col_w = cell + pad
    W = pad + col_w * 4 + 210
    H = pad + (cell + 26) * len(rows)
    canvas = Image.new('RGB', (W, H), (28, 30, 34))
    draw = ImageDraw.Draw(canvas)

    for i, row in enumerate(rows):
        res = match_row(img, row, lib)
        y = pad + i * (cell + 26)
        box = res[0][2]
        if box:
            x0, y0, s = box
            crop = cv2.resize(img[y0:y0 + s, x0:x0 + s], (cell, cell), interpolation=cv2.INTER_AREA)
        else:
            crop = np.zeros((cell, cell, 3), np.uint8)
        canvas.paste(Image.fromarray(crop[:, :, ::-1]), (pad, y))
        draw.text((pad, y + cell + 2), row['name'][:16], fill=(170, 170, 170), font=font_s)
        for j, (score, name, _) in enumerate(res[:3]):
            tpl = next(f for n, f in lib if n == name)
            t = cv2.resize(tpl, (cell, cell), interpolation=cv2.INTER_AREA)
            x = pad + col_w * (j + 1)
            canvas.paste(Image.fromarray(t[:, :, ::-1]), (x, y))
            color = (120, 230, 140) if j == 0 else (150, 150, 150)
            draw.text((x, y + cell + 2), f'{name} {score:.2f}', fill=color, font=font)
    canvas.save(out)
    print('saved', out)
    for i, row in enumerate(rows):
        res = match_row(img, row, lib)
        print(i, row['name'], '->', [(n, round(s, 3)) for s, n, _ in res[:3]])


if __name__ == '__main__':
    main()
