"""
Generate high-resolution, anti-aliased icons for Simple Core (SC v1)
matching the Simple Series (Simple Shopping List & Simple Budget Tracker) emerald gradient palette:
  - Background gradient: #10b981 (top-left) -> #047857 (bottom-right)
  - Primary icon stroke: #ffffff
  - Accent highlight:    #a7f3d0
  - Badge fill:          #047857
"""

import os
from PIL import Image, ImageDraw

COLOR_START = (16, 185, 129)        # #10b981
COLOR_END   = (4, 120, 87)          # #047857
COLOR_WHITE = (255, 255, 255, 255)  # #ffffff
COLOR_MINT  = (167, 243, 208, 255)  # #a7f3d0
COLOR_DARK  = (4, 120, 87, 255)     # #047857


def make_diagonal_gradient(size):
    img = Image.new("RGBA", (size, size))
    pixels = img.load()
    denom = float(2 * (size - 1)) if size > 1 else 1.0
    r0, g0, b0 = COLOR_START
    r1, g1, b1 = COLOR_END
    dr, dg, db = r1 - r0, g1 - g0, b1 - b0

    for y in range(size):
        for x in range(size):
            t = (x + y) / denom
            pixels[x, y] = (
                int(r0 + dr * t + 0.5),
                int(g0 + dg * t + 0.5),
                int(b0 + db * t + 0.5),
                255,
            )
    return img


def draw_thick_line(draw, p1, p2, width, color):
    r = width / 2.0
    draw.line([p1, p2], fill=color, width=int(round(width)))
    for px, py in (p1, p2):
        draw.ellipse((px - r, py - r, px + r, py + r), fill=color)


def draw_thick_polyline(draw, points, width, color):
    for i in range(len(points) - 1):
        draw_thick_line(draw, points[i], points[i + 1], width, color)


def render_icon(size, shape="squircle"):
    scale = 4
    S = size * scale
    u = S / 512.0

    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    grad = make_diagonal_gradient(S)

    mask = Image.new("L", (S, S), 0)
    mdraw = ImageDraw.Draw(mask)
    if shape == "full":
        mdraw.rectangle((0, 0, S, S), fill=255)
    elif shape == "squircle":
        pad = int(round(24 * u))
        radius = int(round(108 * u))
        mdraw.rounded_rectangle((pad, pad, S - pad, S - pad), radius=radius, fill=255)
    elif shape == "round":
        pad = int(round(16 * u))
        mdraw.ellipse((pad, pad, S - pad, S - pad), fill=255)

    canvas.paste(grad, (0, 0), mask)
    draw = ImageDraw.Draw(canvas)

    sw_main = 25.0 * u
    sw_sub = 21.0 * u
    half_sw = sw_main / 2.0

    # 1. Vertical Core Interconnect Pillars (Mint #a7f3d0)
    draw_thick_line(draw, (184 * u, 232 * u), (184 * u, 280 * u), sw_sub, COLOR_MINT)
    draw_thick_line(draw, (328 * u, 232 * u), (328 * u, 280 * u), sw_sub, COLOR_MINT)

    # 2. Top Server Blade (White rounded rectangle: x=116, y=128, w=280, h=104, rx=28)
    draw.rounded_rectangle(
        (116 * u - half_sw, 128 * u - half_sw, 396 * u + half_sw, 232 * u + half_sw),
        radius=int(round(28 * u + half_sw)),
        fill=COLOR_DARK,
        outline=COLOR_WHITE,
        width=int(round(sw_main)),
    )
    # Top Node LED & Status Bar (Mint #a7f3d0)
    r_led = 13.5 * u
    draw.ellipse((172 * u - r_led, 180 * u - r_led, 172 * u + r_led, 180 * u + r_led), fill=COLOR_MINT)
    draw_thick_line(draw, (220 * u, 180 * u), (340 * u, 180 * u), sw_sub, COLOR_MINT)

    # 3. Bottom Server Blade (White rounded rectangle: x=116, y=280, w=280, h=104, rx=28)
    draw.rounded_rectangle(
        (116 * u - half_sw, 280 * u - half_sw, 396 * u + half_sw, 384 * u + half_sw),
        radius=int(round(28 * u + half_sw)),
        fill=COLOR_DARK,
        outline=COLOR_WHITE,
        width=int(round(sw_main)),
    )
    # Bottom Node LED (Mint) & Bar (White)
    draw.ellipse((172 * u - r_led, 332 * u - r_led, 172 * u + r_led, 332 * u + r_led), fill=COLOR_MINT)
    draw_thick_line(draw, (220 * u, 332 * u), (284 * u, 332 * u), sw_sub, COLOR_WHITE)

    # 4. Sync Checkmark Badge on Bottom-Right (cx=364, cy=356, r=56)
    bx, by, br = 364 * u, 356 * u, 58 * u
    b_sw = int(round(22 * u))
    draw.ellipse((bx - br, by - br, bx + br, by + br), fill=COLOR_DARK, outline=COLOR_WHITE, width=b_sw)
    check_pts = [(338 * u, 356 * u), (356 * u, 374 * u), (392 * u, 336 * u)]
    draw_thick_polyline(draw, check_pts, 21.0 * u, COLOR_MINT)

    return canvas.resize((size, size), Image.Resampling.LANCZOS)


def main():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    outputs = [
        (os.path.join(base_dir, "icon-512.png"), 512, "squircle"),
        (os.path.join(base_dir, "public", "icons", "icon-512.png"), 512, "squircle"),
        (os.path.join(base_dir, "public", "icons", "icon-192.png"), 192, "squircle"),
        (os.path.join(base_dir, "public", "favicon.png"), 64, "squircle"),
    ]
    for path, size, shape in outputs:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        img = render_icon(size, shape=shape)
        img.save(path, "PNG", optimize=True)
        print(f"Generated {path} ({size}x{size})")


if __name__ == "__main__":
    main()
