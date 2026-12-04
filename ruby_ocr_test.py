import io
import requests
import pytesseract
from PIL import Image, ImageOps, ImageEnhance, ImageFilter

URL = "https://dm.takaratomy.co.jp/wp-content/card/cardimage/dmrp04m-016.jpg"
response = requests.get(URL, timeout=30, headers={
    "User-Agent": "Mozilla/5.0",
    "Referer": "https://dm.takaratomy.co.jp/card/",
})
response.raise_for_status()
image = Image.open(io.BytesIO(response.content)).convert("RGB")
width, height = image.size
print(f"OCR test image: {width}x{height}", flush=True)

# Card title ruby is printed immediately above the main card name.
regions = {
    "ruby_band": (0.25, 0.025, 0.75, 0.085),
    "tight_center": (0.32, 0.025, 0.68, 0.080),
    "title_top": (0.18, 0.020, 0.82, 0.115),
}
for name, (left, top, right, bottom) in regions.items():
    crop = image.crop((
        int(width * left), int(height * top),
        int(width * right), int(height * bottom),
    ))
    crop = crop.resize((crop.width * 6, crop.height * 6), Image.Resampling.LANCZOS)
    gray = ImageOps.grayscale(crop)
    gray = ImageOps.autocontrast(gray)
    gray = ImageEnhance.Contrast(gray).enhance(2.0)
    for psm in (6, 7, 11, 13):
        result = pytesseract.image_to_string(
            gray, lang="Japanese", config=f"--oem 1 --psm {psm}"
        ).strip().replace("\n", " ")
        print(f"{name} psm={psm}: {result!r}", flush=True)
