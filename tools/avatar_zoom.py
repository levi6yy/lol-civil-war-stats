"""放大某一行头像，便于肉眼核对
用法：python tools/avatar_zoom.py "战绩图/1.png" "shots/ocr1.json" 0 out.png
"""
import os
import sys
import numpy as np
import cv2
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(ROOT, '英雄头像')
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from avatar_test import imread_u, load_library, rows_from_ocr, match_row

font = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 16)


def main():
    target, ocr_json, idx, out = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
    lib = load_library()
    img = imread_u(target)
    rows = rows_from_ocr(ocr_json, img.shape[1])
    row = rows[idx]
    res = match_row(img, row, lib)
    Z = 200
    tiles = []
    box = res[0][2]
    x0, y0, s = box
    crop = cv2.resize(img[y0:y0 + s, x0:x0 + s], (Z, Z), interpolation=cv2.INTER_CUBIC)
    tiles.append(('截图', crop))
    for score, name, _ in res[:4]:
        tpl = next(f for n, f in lib if n == name)
        tiles.append((f'{name} {score:.2f}', cv2.resize(tpl, (Z, Z), interpolation=cv2.INTER_AREA)))
    canvas = Image.new('RGB', (Z * len(tiles) + 10 * (len(tiles) + 1), Z + 30), (30, 30, 34))
    d = ImageDraw.Draw(canvas)
    for i, (label, im) in enumerate(tiles):
        x = 10 + i * (Z + 10)
        canvas.paste(Image.fromarray(cv2.cvtColor(im, cv2.COLOR_BGR2RGB)), (x, 10))
        d.text((x, Z + 14), label, fill=(200, 200, 200), font=font)
    canvas.save(out)
    print('saved', out)


if __name__ == '__main__':
    main()
