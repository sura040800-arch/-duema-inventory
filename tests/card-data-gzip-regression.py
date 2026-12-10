#!/usr/bin/env python3
"""Verify the compressed card payload is byte-identical after decompression."""
from pathlib import Path
import gzip
import json

source = Path("data/cards.json")
compressed = Path("data/cards.json.gz")
if not source.is_file() or not compressed.is_file():
    raise SystemExit("card data source or gzip file is missing")
raw = source.read_bytes()
decoded = gzip.decompress(compressed.read_bytes())
if raw != decoded:
    raise SystemExit("gzip payload does not exactly match cards.json")
cards = json.loads(decoded)
if not isinstance(cards, list) or len(cards) < 10000:
    raise SystemExit(f"unexpected card payload: {type(cards).__name__}, count={len(cards) if isinstance(cards, list) else 'n/a'}")
ratio = compressed.stat().st_size / source.stat().st_size
if ratio >= 0.8:
    raise SystemExit(f"gzip compression is unexpectedly weak: {ratio:.1%} of original")
print(f"PASS: {len(cards):,} cards; exact decompression match")
print(f"Original: {len(raw):,} bytes; gzip: {len(decoded) if False else compressed.stat().st_size:,} bytes ({ratio:.1%})")
