"""Делает из снимка подставное видео для live.js и offline.js: python3 make_mjpeg.py <снимок.jpg> <видео.mjpeg>"""
import sys, io
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB").resize((640, 480)); buf = io.BytesIO(); im.save(buf, "JPEG", quality=90)
open(sys.argv[2], "wb").write(buf.getvalue() * 30)
