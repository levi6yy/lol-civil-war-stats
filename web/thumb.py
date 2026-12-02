# -*- coding: utf-8 -*-
"""生成网页预览用 WebP 缩略图（服务端按需调用，结果缓存在 data/thumbs）。"""
import io
import json
import os
import sys

from PIL import Image

Image.MAX_IMAGE_PIXELS = 80_000_000


def main():
    if len(sys.argv) < 4:
        print(json.dumps({"ok": False, "error": "usage: thumb.py src out width [quality]"}, ensure_ascii=False))
        return 1
    src, out, width = sys.argv[1], sys.argv[2], int(sys.argv[3])
    quality = int(sys.argv[4]) if len(sys.argv) > 4 else 78
    width = max(240, min(1600, width))
    try:
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with Image.open(src) as im:
            im.load()
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGB")
            if im.width > width:
                height = max(1, round(im.height * width / im.width))
                im = im.resize((width, height), Image.Resampling.LANCZOS)
            if im.mode == "RGBA":
                # WebP 有透明通道；但截图不需要，转白底避免部分浏览器显示异常
                bg = Image.new("RGB", im.size, (255, 255, 255))
                bg.paste(im, mask=im.split()[-1])
                im = bg
            im.save(out, "WEBP", quality=quality, method=4)
        print(json.dumps({"ok": True, "out": out, "bytes": os.path.getsize(out)}, ensure_ascii=False))
        return 0
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 2


if __name__ == "__main__":
    sys.exit(main())
