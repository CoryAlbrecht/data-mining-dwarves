/**
 * The fallback fonts every Theme's font stack ends in (docs/DESIGN.md "Themes"). A Theme ships
 * its own retro face in config/themes/fonts/ and lists it first; these cover the rest:
 *
 *   1. DMD Unifont: GNU Unifont split into unicode-range chunks (scripts/build-unifont.py). It
 *      covers ~57k BMP characters (box drawing, blocks, arrows, Greek, Cyrillic, CJK…) plus
 *      GNU Unifont Upper for U+1FB00–U+1FBFF (Symbols for Legacy Computing). The browser falls back
 *      to it per character and downloads only the chunks a page uses.
 *   2. Noto Emoji: monochrome emoji, so they take the Theme's ink instead of rendering in colour.
 */
import '@fontsource/noto-emoji';
import './unifont.css';
