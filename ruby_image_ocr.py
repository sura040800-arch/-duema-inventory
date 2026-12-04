"""カード画像の名前欄からルビを抽出する実験用OCR。

Usage:
  python ruby_image_ocr.py path/to/card.jpg
Requires Pillow and Tesseract with Japanese traineddata (jpn).
"""
import argparse
import re
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter, ImageOps


# 公式カード画像の上端にあるカード名・ルビ欄の相対位置。
# ルビだけを切り出すため、カード名の太い文字が混ざりにくい高さに限定する。
RUBY_BOX = (0.40, 0.035, 0.60, 0.065)


def normalize_reading(text):
    text = text.replace(" ", "").replace("\u3000", "")
    text = re.sub(r"[^ぁ-ゖァ-ヺー]", "", text)
    return text


def extract_card_image_reading(image_path, debug=False):
    image = Image.open(image_path).convert("RGB")
    width, height = image.size
    left, top, right, bottom = RUBY_BOX
    crop = image.crop((
        round(width * left),
        round(height * top),
        round(width * right),
        round(height * bottom),
    ))

    # 小さなルビを拡大し、薄い印刷にも対応するため複数の前処理を試す。
    candidates = []
    for scale in (10, 14, 18):
        enlarged = crop.resize(
            (max(1, crop.width * scale), max(1, crop.height * scale)),
            Image.Resampling.LANCZOS,
        )
        gray = ImageOps.grayscale(enlarged)
        gray = ImageEnhance.Contrast(gray).enhance(2.2)
        gray = gray.filter(ImageFilter.SHARPEN)
        # ルビ欄だけを切り出しているため、1行テキストとして認識させる。
        for psm in (7, 8, 13):
            proc = subprocess.run(
                ["tesseract", "stdin", "stdout", "-l", "jpn",
                 "--psm", str(psm)],
                input=_image_bytes(gray),
                capture_output=True,
                check=False,
            )
            raw = proc.stdout.decode("utf-8", errors="replace")
            reading = normalize_reading(raw)
            if reading:
                candidates.append((reading, scale, psm, raw.strip()))

    if debug:
        for item in candidates:
            print(f"OCR candidate: {item}", flush=True)

    if not candidates:
        return ""

    # 複数条件で同じ読みが得られた候補を優先する。
    counts = {}
    for reading, scale, psm, raw in candidates:
        counts[reading] = counts.get(reading, 0) + 1
    return sorted(
        counts,
        key=lambda value: (counts[value], len(value)),
        reverse=True,
    )[0]


def _image_bytes(image):
    from io import BytesIO
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("image", type=Path)
    parser.add_argument("--debug", action="store_true")
    parser.add_argument("--expect", default="")
    args = parser.parse_args()

    reading = extract_card_image_reading(args.image, debug=args.debug)
    print(f"IMAGE_RUBY={reading}", flush=True)
    if args.expect and reading != args.expect:
        print(f"EXPECTED={args.expect}", flush=True)
        sys.exit(2)
    if not reading:
        sys.exit(1)


if __name__ == "__main__":
    main()
