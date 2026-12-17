#!/usr/bin/env python3
"""Generate the extension icons (map pin) as PNGs, stdlib only.

Icons are not committed (binary files); the release workflow runs this
before zipping, and local development runs it once after cloning.
"""
import math
import os
import struct
import zlib

BLUE = (11, 87, 208, 255)
WHITE = (255, 255, 255, 255)
TRANSPARENT = (0, 0, 0, 0)


def pin_pixel(x, y):
    """x, y in [0, 1) canvas coordinates. Returns an RGBA tuple."""
    cx, cy, r = 0.5, 0.39, 0.293
    # Pin head: circle. Tail: triangle tapering to the bottom point.
    in_head = (x - cx) ** 2 + (y - cy) ** 2 <= r * r
    tail_top, tail_bottom = cy + 0.10, 0.92
    in_tail = False
    if tail_top <= y <= tail_bottom:
        half_width = 0.205 * (tail_bottom - y) / (tail_bottom - tail_top)
        in_tail = abs(x - cx) <= half_width
    if not (in_head or in_tail):
        return TRANSPARENT
    if (x - cx) ** 2 + (y - cy) ** 2 <= 0.121**2:
        return WHITE
    return BLUE


def render(size, supersample=4):
    rows = []
    for py in range(size):
        row = bytearray()
        for px in range(size):
            acc = [0, 0, 0, 0]
            for sy in range(supersample):
                for sx in range(supersample):
                    x = (px + (sx + 0.5) / supersample) / size
                    y = (py + (sy + 0.5) / supersample) / size
                    rgba = pin_pixel(x, y)
                    # Premultiply by alpha so edges blend cleanly.
                    a = rgba[3] / 255
                    acc[0] += rgba[0] * a
                    acc[1] += rgba[1] * a
                    acc[2] += rgba[2] * a
                    acc[3] += rgba[3]
            n = supersample * supersample
            alpha = acc[3] / n
            if alpha > 0:
                rgb = [round(acc[i] / n / (alpha / 255)) for i in range(3)]
            else:
                rgb = [0, 0, 0]
            row += bytes([*rgb, round(alpha)])
        rows.append(b"\x00" + bytes(row))
    return b"".join(rows)


def write_png(path, size):
    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(render(size), 9))
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png)


def main():
    out_dir = os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "..", "extension", "icons"
    )
    os.makedirs(out_dir, exist_ok=True)
    for size in (16, 32, 48, 128):
        path = os.path.join(out_dir, f"icon{size}.png")
        write_png(path, size)
        print("wrote", path)


if __name__ == "__main__":
    main()
