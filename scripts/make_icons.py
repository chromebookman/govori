"""Рисует простые PNG-иконки (микрофон на оранжевом фоне) без сторонних библиотек."""
import struct, zlib, math, sys, os

def png(path, n):
    S = 4  # суперсэмплинг для сглаживания
    px = []
    for y in range(n):
        row = bytearray()
        for x in range(n):
            acc = [0, 0, 0, 0]
            for sy in range(S):
                for sx in range(S):
                    u = (x + (sx + .5) / S) / n; v = (y + (sy + .5) / S) / n
                    c = shade(u, v)
                    for i in range(4): acc[i] += c[i]
            row += bytes(int(a / S / S) for a in acc)
        px.append(b"\0" + bytes(row))
    raw = zlib.compress(b"".join(px), 9)
    def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) + chunk(b"IDAT", raw) + chunk(b"IEND", b""))

def rrect(u, v, x0, y0, x1, y1, r):
    dx = max(x0 + r - u, 0, u - (x1 - r)); dy = max(y0 + r - v, 0, v - (y1 - r))
    return dx * dx + dy * dy <= r * r and x0 <= u <= x1 and y0 <= v <= y1

def shade(u, v):
    if not rrect(u, v, 0.02, 0.02, 0.98, 0.98, 0.22):
        return (0, 0, 0, 0)
    bg = (194, 65, 12, 255); fg = (255, 255, 255, 255)
    # капсула микрофона
    if rrect(u, v, 0.38, 0.18, 0.62, 0.60, 0.12): return fg
    # дуга-держатель
    d = math.hypot(u - 0.5, v - 0.45)
    if v > 0.45 and 0.19 <= d <= 0.25: return fg
    # ножка и подставка
    if 0.47 <= u <= 0.53 and 0.68 <= v <= 0.80: return fg
    if rrect(u, v, 0.34, 0.78, 0.66, 0.84, 0.03): return fg
    return bg

out = sys.argv[1]
for n in (16, 32, 48, 128):
    png(os.path.join(out, f"icon{n}.png"), n)
