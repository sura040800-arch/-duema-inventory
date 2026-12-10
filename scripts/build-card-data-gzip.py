#!/usr/bin/env python3
"""Create a deterministic gzip copy of cards.json for smaller browser downloads."""
from pathlib import Path
import gzip

source = Path("data/cards.json")
target = Path("data/cards.json.gz")
if not source.is_file():
    raise SystemExit("data/cards.json is missing")
with source.open("rb") as src, target.open("wb") as raw_out:
    with gzip.GzipFile(filename="", mode="wb", fileobj=raw_out, compresslevel=9, mtime=0) as out:
        while chunk := src.read(1024 * 1024):
            out.write(chunk)
print(f"cards.json: {source.stat().st_size:,} bytes")
print(f"cards.json.gz: {target.stat().st_size:,} bytes")
print(f"reduction: {(1 - target.stat().st_size / source.stat().st_size) * 100:.1f}%")
