"""Generate high-resolution Apple Weather-inspired PNG & ICO icons using pure Python (no external packages needed)."""
import math
import os
import struct
import zlib


def write_png(path: str, width: int, height: int, rgba_bytes: bytes) -> None:
    def chunk(chunk_type: bytes, data: bytes) -> bytes:
        c = chunk_type + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(png)


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, v))


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = clamp((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def blend(dst, src):
    dr, dg, db, da = dst
    sr, sg, sb, sa = src
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    out_r = (sr * sa + dr * da * (1.0 - sa)) / out_a
    out_g = (sg * sa + dg * da * (1.0 - sa)) / out_a
    out_b = (sb * sa + db * da * (1.0 - sa)) / out_a
    return (out_r, out_g, out_b, out_a)


def render_weather_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    for y in range(size):
        ny = (y + 0.5) / size
        for x in range(size):
            nx = (x + 0.5) / size
            # Rounded squircle background mask
            px = abs(nx - 0.5) * 2.0
            py = abs(ny - 0.5) * 2.0
            r = 0.44
            qx = max(px - (0.92 - r), 0.0)
            qy = max(py - (0.92 - r), 0.0)
            dist_bg = math.hypot(qx, qy) - r
            bg_alpha = 1.0 - smoothstep(-2.0 / size, 2.0 / size, dist_bg)

            if bg_alpha <= 0.001:
                continue

            # Apple Weather deep sky blue vertical gradient
            t = clamp(ny * 1.1)
            br = 0.11 * (1 - t) + 0.27 * t
            bg = 0.34 * (1 - t) + 0.61 * t
            bb = 0.78 * (1 - t) + 0.96 * t
            # subtle top-left radial glow
            glow = math.exp(-((nx - 0.32) ** 2 + (ny - 0.26) ** 2) * 5.0) * 0.16
            col = (clamp(br + glow), clamp(bg + glow), clamp(bb + glow * 0.6), bg_alpha)

            # Sun sphere (upper-right)
            sx, sy = 0.61, 0.36
            sd = math.hypot(nx - sx, ny - sy)
            sun_halo = math.exp(-sd * sd * 18.0) * 0.38
            col = blend(col, (1.0, 0.86, 0.35, sun_halo * bg_alpha))

            sun_r = 0.19
            sun_a = 1.0 - smoothstep(sun_r - 1.5 / size, sun_r + 1.5 / size, sd)
            if sun_a > 0.0:
                st = clamp((ny - (sy - sun_r)) / (2 * sun_r))
                sr = 1.0
                sg = 0.88 * (1 - st) + 0.68 * st
                sb = 0.30 * (1 - st) + 0.12 * st
                col = blend(col, (sr, sg, sb, sun_a * bg_alpha))

            # Fluffy glass-white cloud (lower-left / center)
            # Combine 3 circles + pill base
            c1 = math.hypot(nx - 0.36, ny - 0.58) - 0.155
            c2 = math.hypot(nx - 0.52, ny - 0.53) - 0.185
            c3 = math.hypot(nx - 0.66, ny - 0.61) - 0.13
            # Capsule bottom from x=0.35..0.67 at y=0.63
            cx = clamp(nx, 0.35, 0.67)
            c4 = math.hypot(nx - cx, ny - 0.63) - 0.115
            cloud_d = min(c1, c2, c3, c4)
            cloud_a = 1.0 - smoothstep(-1.8 / size, 1.8 / size, cloud_d)
            if cloud_a > 0.0:
                ct = clamp((ny - 0.35) / 0.42)
                cr = 1.0 * (1 - ct) + 0.87 * ct
                cg = 1.0 * (1 - ct) + 0.92 * ct
                cb = 1.0 * (1 - ct) + 0.99 * ct
                col = blend(col, (cr, cg, cb, cloud_a * 0.97 * bg_alpha))

            # Subtle inner specular rim
            rim = smoothstep(-0.04, 0.0, dist_bg) * bg_alpha * 0.18
            col = blend(col, (1.0, 1.0, 1.0, rim))

            idx = (y * size + x) * 4
            buf[idx] = int(clamp(col[0]) * 255)
            buf[idx + 1] = int(clamp(col[1]) * 255)
            buf[idx + 2] = int(clamp(col[2]) * 255)
            buf[idx + 3] = int(clamp(col[3]) * 255)

    return bytes(buf)


def write_ico(path: str, png_entries: list[tuple[int, bytes]]) -> None:
    count = len(png_entries)
    header = struct.pack("<HHH", 0, 1, count)
    offset = 6 + 16 * count
    directory = bytearray()
    payload = bytearray()
    for sz, png_bytes in png_entries:
        w = 0 if sz >= 256 else sz
        h = 0 if sz >= 256 else sz
        directory.extend(struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(png_bytes), offset))
        payload.extend(png_bytes)
        offset += len(png_bytes)
    with open(path, "wb") as f:
        f.write(header + directory + payload)


def main() -> None:
    out_dir = os.path.join("src-tauri", "icons")
    os.makedirs(out_dir, exist_ok=True)
    sizes = [16, 32, 48, 64, 128, 256, 512]
    rendered = {}
    for s in sizes:
        rgba = render_weather_icon(s)
        tmp = os.path.join(out_dir, f"_tmp_{s}.png")
        write_png(tmp, s, s, rgba)
        with open(tmp, "rb") as f:
            rendered[s] = f.read()
        os.remove(tmp)

    def save(name: str, sz: int) -> None:
        with open(os.path.join(out_dir, name), "wb") as f:
            f.write(rendered[sz])

    save("32x32.png", 32)
    save("128x128.png", 128)
    save("128x128@2x.png", 256)
    save("icon.png", 512)
    save("tray-icon.png", 32)
    write_ico(
        os.path.join(out_dir, "icon.ico"),
        [(s, rendered[s]) for s in (16, 32, 48, 64, 128, 256)],
    )
    print("Generated Weather icons in", out_dir)


if __name__ == "__main__":
    main()
