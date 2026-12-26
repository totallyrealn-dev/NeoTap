"""Draw NeoTap's own geometric app icon using only the Python standard library."""
from pathlib import Path
import math
import struct
import zlib

out = Path(__file__).resolve().parent / "mac"


def rounded_box(x, y, cx, cy, hx, hy, radius):
    qx, qy = abs(x - cx) - hx + radius, abs(y - cy) - hy + radius
    return math.hypot(max(qx, 0), max(qy, 0)) + min(max(qx, qy), 0) - radius


def line(x, y, ax, ay, bx, by, radius):
    dx, dy = bx - ax, by - ay
    t = max(0, min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(x - ax - t * dx, y - ay - t * dy) - radius


def png(size):
    scale = 512 / size
    raw = bytearray()
    corners = [(136, 153), (376, 153), (136, 339), (376, 339)]
    for row in range(size):
        raw.append(0)
        y = (row + .5) * scale
        for col in range(size):
            x = (col + .5) * scale
            bg = rounded_box(x, y, 256, 256, 230, 230, 100)
            alpha = max(0, min(1, .5 - bg / scale))
            if not alpha:
                raw.extend((0, 0, 0, 0))
                continue
            t = (x + y) / 1024
            rgb = [round(76 + 48 * t), round(96 - 10 * t), round(246 - 12 * t)]
            screen = abs(rounded_box(x, y, 256, 246, 136, 109, 26)) - 5
            ring = abs(math.hypot(x - 256, y - 246) - 48) - 4
            center = math.hypot(x - 256, y - 246) - 12
            stand = min(line(x, y, 256, 362, 256, 387, 5),
                        line(x, y, 216, 390, 296, 390, 5))
            pads = min(math.hypot(x - a, y - b) - 13 for a, b in corners)
            foreground = min(screen, ring, center, stand, pads)
            ink = max(0, min(1, .5 - foreground / scale))
            rgb = [round(c * (1 - ink) + 247 * ink) for c in rgb]
            raw.extend((*rgb, round(alpha * 255)))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))


images = {size: png(size) for size in [32, 128, 256, 512, 1024]}
entries = []
for size, kind in [(32, b"icp5"), (128, b"ic07"), (256, b"ic08"), (512, b"ic09"), (1024, b"ic10")]:
    image = images[size]
    entries.append(kind + struct.pack(">I", len(image) + 8) + image)
payload = b"".join(entries)
(out / "AppIcon.icns").write_bytes(b"icns" + struct.pack(">I", len(payload) + 8) + payload)
(out / "AppIcon-preview.png").write_bytes(images[512])
print("Created NeoTap app icon.")
