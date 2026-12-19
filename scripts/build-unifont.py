#!/usr/bin/env python3
"""Split GNU Unifont (~4.7 MB) and Unifont Upper into small unicode-range chunks.

Browsers download a chunk only when the page uses a character in its range, so the CRT levels
get Unifont as a per-character fallback for nearly the whole Basic Multilingual Plane plus
selected Plane 1 blocks (U+1FB00–U+1FBFF, Symbols for Legacy Computing) without loading the whole
font.

    npm run fonts:unifont   (needs: pip install fonttools brotli)

Writes apps/client/public/fonts/unifont/*.woff2, apps/client/src/fonts/unifont.css and
apps/client/src/fonts/unifontWide.ts (the code points Unifont draws full-width, 16×16).
Commit the output so nobody needs Python just to build the client.
"""
import argparse
import hashlib
import io
import os
import sys
import urllib.request
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'node_modules/@fontsource/unifont/files/unifont-latin-400-normal.woff2'
OUT_DIR = ROOT / 'apps/client/public/fonts/unifont'
CSS_OUT = ROOT / 'apps/client/src/fonts/unifont.css'
WIDE_OUT = ROOT / 'apps/client/src/fonts/unifontWide.ts'
FAMILY = 'DMD Unifont'

UPPER_VERSION = '18.0.02'
UPPER_URL = f'https://unifoundry.com/pub/unifont/unifont-{UPPER_VERSION}/font-builds/unifont_upper-{UPPER_VERSION}.otf'
UPPER_SHA256 = '3d2b61b5f5b30cd161932f5d0dd6c66a65bcb8e3a25d2430aebe21f2f875140d'
UPPER_CACHE = ROOT / f'node_modules/.cache/unifont/unifont_upper-{UPPER_VERSION}.otf'
UPPER_RANGES: list[tuple[int, int]] = [
    (0x1FB00, 0x1FC00),  # Symbols for Legacy Computing (includes U+1FBC5 🯅)
]

# Hand-picked chunk boundaries: small chunks where a game UI is likely to reach
# (symbols, box drawing, arrows), bigger ones for large scripts like CJK.
BOUNDARIES = [
    0x0000, 0x0250, 0x0370, 0x0530, 0x0900, 0x1000, 0x1E00, 0x2000, 0x2100, 0x2190,
    0x2300, 0x2500, 0x2600, 0x2700, 0x2800, 0x2900, 0x2C00, 0x3000, 0x3100, 0x3400,
    0x4E00, 0x5A00, 0x6600, 0x7200, 0x7E00, 0x8A00, 0x9600, 0xA000, 0xAC00, 0xD800,
    0xE000, 0xF900, 0x10000,
]


def ensure_upper_source(override: Path | None) -> Path:
    """Return a verified path to GNU Unifont Upper, downloading and caching it if needed."""
    if override is not None:
        if not override.exists():
            raise FileNotFoundError(f'Missing --upper / UNIFONT_UPPER file: {override}')
        digest = hashlib.sha256(override.read_bytes()).hexdigest()
        if digest != UPPER_SHA256:
            raise ValueError(f'SHA-256 mismatch for {override}: expected {UPPER_SHA256}, got {digest}')
        return override
    if UPPER_CACHE.exists():
        digest = hashlib.sha256(UPPER_CACHE.read_bytes()).hexdigest()
        if digest == UPPER_SHA256:
            return UPPER_CACHE
    print(f'Downloading {UPPER_URL}…', flush=True)
    with urllib.request.urlopen(UPPER_URL) as resp:
        data = resp.read()
    digest = hashlib.sha256(data).hexdigest()
    if digest != UPPER_SHA256:
        raise ValueError(f'SHA-256 mismatch for {UPPER_URL}: expected {UPPER_SHA256}, got {digest}')
    UPPER_CACHE.parent.mkdir(parents=True, exist_ok=True)
    UPPER_CACHE.write_bytes(data)
    return UPPER_CACHE


def subset_chunks(
    font_bytes: bytes,
    cmap: dict[int, str],
    ranges: list[tuple[int, int]],
    faces: list[str],
    *,
    prune_unicode_ranges: bool = True,
) -> int:
    total = 0
    for lo, hi in ranges:
        cps = sorted(c for c in cmap if lo <= c < hi)
        if not cps:
            continue
        opts = subset.Options()
        opts.flavor = 'woff2'
        opts.layout_features = []
        opts.name_IDs = ['*']
        opts.notdef_outline = False
        opts.prune_unicode_ranges = prune_unicode_ranges
        sub = subset.Subsetter(opts)
        font = TTFont(io.BytesIO(font_bytes))
        sub.populate(unicodes=cps)
        sub.subset(font)
        buf = io.BytesIO()
        font.flavor = 'woff2'
        font.save(buf)
        name = f'unifont-{lo:04x}-{hi - 1:04x}.woff2'
        (OUT_DIR / name).write_bytes(buf.getvalue())
        total += buf.tell()
        faces.append(
            '@font-face {\n'
            f"  font-family: '{FAMILY}';\n"
            f"  src: url('/fonts/unifont/{name}') format('woff2');\n"
            '  font-display: swap;\n'
            f'  unicode-range: U+{cps[0]:04X}-{cps[-1]:04X};\n'
            '}\n'
        )
        print(f'{name:32} {len(cps):6} glyphs {buf.tell() / 1024:8.1f} KB', flush=True)
    return total


def main() -> int:
    parser = argparse.ArgumentParser(description='Build chunked DMD Unifont WOFF2 files.')
    parser.add_argument('--upper', type=Path, default=None, help='Path to unifont_upper-*.otf')
    args = parser.parse_args()
    upper_override = args.upper or (Path(os.environ['UNIFONT_UPPER']) if os.environ.get('UNIFONT_UPPER') else None)

    if not SRC.exists():
        print(f'Missing {SRC}. Run npm install first.', file=sys.stderr)
        return 1
    upper_path = ensure_upper_source(upper_override)

    # Decoding the WOFF2 source is slow in pure Python (~2 min), so decode it once to TTF bytes
    # and re-open those cheaply for each chunk.
    print('Decoding source font (slow, once)…', flush=True)
    src = TTFont(SRC)
    src.flavor = None
    ttf = io.BytesIO()
    src.save(ttf)
    ttf_bytes = ttf.getvalue()
    cmap = src.getBestCmap()

    upper_bytes = upper_path.read_bytes()
    upper_src = TTFont(io.BytesIO(upper_bytes))
    upper_cmap = upper_src.getBestCmap()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for old in OUT_DIR.glob('*.woff2'):
        old.unlink()

    faces: list[str] = []
    total = subset_chunks(ttf_bytes, cmap, list(zip(BOUNDARIES, BOUNDARIES[1:])), faces, prune_unicode_ranges=True)
    total += subset_chunks(upper_bytes, upper_cmap, UPPER_RANGES, faces, prune_unicode_ranges=False)

    CSS_OUT.parent.mkdir(parents=True, exist_ok=True)
    CSS_OUT.write_text(
        '/* Generated by scripts/build-unifont.py. Do not edit by hand. */\n'
        '/* GNU Unifont & Unifont Upper, SIL OFL 1.1 (via @fontsource/unifont and unifoundry.com). */\n\n'
        + '\n'.join(faces)
    )
    print(f'{len(faces)} chunks, {total / 1024 / 1024:.2f} MB total -> {CSS_OUT.relative_to(ROOT)}')
    upper_cps = {c for lo, hi in UPPER_RANGES for c in upper_cmap if lo <= c < hi}
    write_wide([(src, cmap, None), (upper_src, upper_cmap, upper_cps)])
    return 0


def write_wide(sources: list[tuple[TTFont, dict[int, str], set[int] | None]]) -> None:
    """Write the code points whose glyph is full-width (16×16, not 8×16) as sorted ranges.

    The board stretches half-width glyphs 2× to fill a square cell; full-width ones already fill
    it, so the client skips the stretch for them.
    """
    wide_cps: set[int] = set()
    for font, cmap, allowed in sources:
        upm = font['head'].unitsPerEm
        hmtx = font['hmtx']
        # Unifont's advances are exactly half (upm/2) or full (upm); anything past 3/4 is full.
        for cp, glyph in cmap.items():
            if (allowed is None or cp in allowed) and hmtx[glyph][0] > upm * 3 // 4:
                wide_cps.add(cp)
    ranges: list[list[int]] = []
    for cp in sorted(wide_cps):
        if ranges and ranges[-1][1] == cp - 1:
            ranges[-1][1] = cp
        else:
            ranges.append([cp, cp])
    body = ''.join(f'  [0x{lo:04x}, 0x{hi:04x}],\n' for lo, hi in ranges)
    WIDE_OUT.write_text(
        '// Generated by scripts/build-unifont.py. Do not edit by hand.\n'
        '/** Inclusive code point ranges that GNU Unifont draws full-width (16×16), sorted. */\n'
        f'export const UNIFONT_WIDE: readonly (readonly [number, number])[] = [\n{body}];\n'
    )
    print(f'{len(ranges)} full-width ranges -> {WIDE_OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    sys.exit(main())
