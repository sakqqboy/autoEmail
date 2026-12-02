"""
Encodes the portal's artwork for the bundle.

    python scripts/make-portal-art.py

Input  : build/portal/*.png
Output : src/renderer/src/assets/portal/*.webp

Replace a file in `build/portal/` and run this again rather than putting a PNG
straight into `assets/` — the prompts the artwork was generated from are in
`build/portal-art-prompts.md` beside it.

Why not the PNGs themselves
---------------------------
They arrived as generated PNGs of 1.3 to 1.9 MB each, and the renderer imported
them directly. Six of those is 9.9 MB in a bundle whose code is 812 KB, and
every one of them is a soft-shaded illustration — continuous tone with a wide
alpha ramp, which is the one thing PNG is worst at. The same six as WebP are
870 KB, and on the navy they are drawn on there is nothing to tell them apart.

    badges     8.4 MB -> 760 KB
    backdrop   2.0 MB -> 416 KB

The badges keep their alpha channel; they arrived already cut out, so unlike
the department badges before them there is no background to lift here.

The sizes
---------
`BADGE` is 768px because the home screen draws a badge at 152px and the
transition into a department blows the chosen one up to roughly a third of the
window — about twice the largest it is ever seen at. The backdrop is left at
its own resolution: it is drawn full-bleed behind the whole screen, so there is
no size to reduce it to that is not simply smaller than the window.

`QUALITY` is 92 for the badges and 88 for the backdrop. The badges carry hard
neon rims on dark ground, which is what WebP rings around first; the backdrop
is light and haze with one wireframe globe in it, and nothing in it has an edge
to ring. It is the largest file here at 416 KB — it is the only one that keeps
an alpha channel *and* covers the whole window, so it is also the only one
whose quality is visible at full size.

Deliberately not here: `assets/login-photo-sharp.png`. It is 2.5 MB, and WebP
at 92 would take it to 414 KB — but that file was chosen *because* it is sharp,
after a JPEG of the same picture was tried and replaced. Re-encoding it is a
decision for whoever made that one, not a saving to help oneself to.
"""

from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = ROOT / "build" / "portal"
OUT_DIR = ROOT / "src" / "renderer" / "src" / "assets" / "portal"

BADGES = ["accounting", "hr", "it", "legal", "ma"]
SERVICE_BADGES = ["service-attendance", "service-documents", "service-support"]
PROGRAM_BADGES = [
    "program-documents",
    "program-document-request",
    "program-email-signature",
    "program-employee-directory",
    "program-new-employee-email",
    "program-reset-email-password",
    "program-announcement",
    "program-asset",
    "program-attendance-mail-sender",
    "program-it-issue-report",
]

TRIM_ALPHA = {"program-document-request"}
"""Sources whose transparent presentation margin is not part of the artwork."""
"""
The program entrance pictures supplied for the portal. They use one shared
visual language and arrive as square PNGs with real alpha, so they follow the
same badge pipeline and stay sharp both on the home screen and in the compact
department program cards.
"""
UI_BADGES = ["request-upload"]
"""Compact illustrated controls used by department workspace sections."""
BACKDROP = "background-v3"
"""
The field behind every screen after sign-in. `background-v2` is the version
before it and is left in `build/portal/` unencoded; only the name here decides
which one the bundle gets.

It keeps its alpha channel, and that is not an oversight: the picture is
translucent everywhere (alpha 25 in its darkest corners, 248 at the brightest
neon), so it is meant to be composited over the navy rather than to replace it.
`--portal-backdrop` is what shows through — see `GlobeBackdrop.css`.
"""
DEPARTMENT_BACKDROPS = [f"backdrop-{name}" for name in BADGES]

ASSET_BADGES = [f"asset-{name}" for name in BADGES]
"""
The picture on each department's stores program — one drawing with that
department's name on its plate.

These arrive as 3840px masters from `tcf-asset/design/render-art.mjs`, which
draws them as SVG so the name is always spelled right. They are encoded here
with the other badges because that is what they are: the same navy plinth, the
same gold, shown at the same sizes. Replacing them with a painted picture later
is dropping a PNG in `build/portal/` and running this again.
"""

CHROME = ["button-plate"]
"""
The neon plate the back button wears on every page — the blank from the
customer's button set, with the label left off so the app can write its own.

It is not a picture on a page, it is a control's skin: `BackButton.css` uses it
as a nine-slice (`border-image`) and stretches the middle to fit whatever word
the button carries. That is why the PNG in `build/portal/` is cropped hard to
the plate — border-image measures its slices inward from the file's edges, so
a margin of empty pixels around the artwork would push all four slices off the
shape and the rounded caps would arrive squashed.
"""

CHROME_WIDTH = 640
"""
The button is drawn 42px tall and never larger, so the plate is only ever seen
at 84 device pixels on a high-DPI screen. 640 is chosen for the *corners*
rather than for that height: at this width the plate's 80px corner (of a 960px
master) becomes the 53 that `BackButton.css` names as its slice, and 53 is
still enough pixels to downsample to a clean 16px cap. Changing this width
means changing that number with it.
"""

BADGE = 768
BADGE_QUALITY = 92
BACKDROP_QUALITY = 88

DEPARTMENT_BACKDROP = 640
"""
The department page draws this about 190px tall, level with the heading badge
beside it, so 640 is a little over three times the largest it is ever seen at —
sharp on a high-DPI screen with room to spare. It was 900 while the picture was
standing in for the globe at twice that size.
"""


# ── Lifting a checkerboard, for the sources that arrive wearing one ─────────
#
# The department backdrops are screenshots of a transparency preview: the grey
# squares that mean "nothing here" are painted into the pixels, and the files
# have no alpha channel at all. The badges beside them do, and are left alone —
# `main` decides by looking, not by filename.
#
# The checkerboard is grey where the artwork is saturated blue and gold, and it
# is mid-grey where the robot's white shell is 245 and up. Neither test alone
# is enough: grey by itself eats the shell, and a luminance window by itself
# keeps every blue-grey pixel in the artwork. Together, grown inward from the
# border, they stop at the badge's rim.
#
# The second pass is for Management, whose outer glow fades so far that the
# strict test stopped early and left a ragged fringe of grey squares stuck to
# the top of its circle — visible the moment it was composited on navy. The
# loose pass continues from wherever the strict one stopped, allows a little
# more colour, and may travel no further than REACH from it. That cap is the
# safety rail: the white shell qualifies on colour and is kept out by distance.

TIGHT = 18
LOOSE = 40
REACH = 60
MARGIN = 10


def lift_checkerboard(image: Image.Image) -> Image.Image:
    rgb = np.asarray(image.convert("RGB"), dtype=np.int16)
    height, width, _ = rgb.shape
    spread = rgb.max(axis=2) - rgb.min(axis=2)
    luminance = rgb.mean(axis=2)

    tight = spread <= TIGHT
    border = np.zeros((height, width), dtype=bool)
    border[:8, :] = border[-8:, :] = border[:, :8] = border[:, -8:] = True
    grey = luminance[border & tight]
    if grey.size == 0:
        raise SystemExit("no grey border found — is this the checkerboard export?")
    low, high = float(grey.min()) - MARGIN, float(grey.max()) + MARGIN
    loose = (spread <= LOOSE) & (luminance >= low) & (luminance <= high)

    background = np.zeros((height, width), dtype=bool)
    frontier: deque[tuple[int, int, int]] = deque()

    def seed(y: int, x: int) -> None:
        if tight[y, x] and not background[y, x]:
            background[y, x] = True
            frontier.append((y, x, 0))

    for x in range(width):
        seed(0, x)
        seed(height - 1, x)
    for y in range(height):
        seed(y, 0)
        seed(y, width - 1)

    # One queue, two rules. `depth` counts only the steps taken since leaving
    # the strict region, so the loose rule can never wander off on its own.
    while frontier:
        y, x, depth = frontier.popleft()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = y + dy, x + dx
            if not (0 <= ny < height and 0 <= nx < width) or background[ny, nx]:
                continue
            if tight[ny, nx]:
                background[ny, nx] = True
                frontier.append((ny, nx, 0))
            elif loose[ny, nx] and depth < REACH:
                background[ny, nx] = True
                frontier.append((ny, nx, depth + 1))

    mask = Image.fromarray(np.where(background, 0, 255).astype(np.uint8), mode="L")
    # Sub-pixel blur only: it takes the staircase off the rim without thinning
    # the neon ring, which a 1px blur visibly does.
    mask = mask.filter(ImageFilter.GaussianBlur(0.7))

    lifted = image.convert("RGBA")
    lifted.putalpha(mask)
    box = lifted.getbbox()
    return lifted.crop(box) if box else lifted


def encode(name: str, quality: int, width: int | None) -> None:
    source = SOURCE_DIR / f"{name}.png"
    if not source.exists():
        raise SystemExit(f"missing {source.relative_to(ROOT)}")

    art = Image.open(source)
    if "A" in art.getbands() and np.asarray(art.convert("RGBA"))[..., 3].min() < 250:
        art = art.convert("RGBA")
    elif art.mode == "RGB" and name.startswith("backdrop-"):
        art = lift_checkerboard(art)
    else:
        art = art.convert("RGBA" if "A" in art.getbands() else "RGB")
    if name in TRIM_ALPHA and "A" in art.getbands():
        alpha_box = art.getchannel("A").getbbox()
        if alpha_box:
            art = art.crop(alpha_box)
    if width is not None:
        art = art.resize((width, round(art.height * width / art.width)), Image.LANCZOS)

    out = OUT_DIR / f"{name}.webp"
    art.save(out, "WEBP", quality=quality, method=6)
    before = source.stat().st_size // 1024
    after = out.stat().st_size // 1024
    print(f"  {name:<14} {art.width}x{art.height}  {before:>5} KB -> {after:>4} KB")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for name in BADGES:
        encode(name, BADGE_QUALITY, BADGE)
    for name in SERVICE_BADGES:
        encode(name, BADGE_QUALITY, BADGE)
    for name in PROGRAM_BADGES:
        encode(name, BADGE_QUALITY, BADGE)
    for name in UI_BADGES:
        encode(name, BADGE_QUALITY, BADGE)
    for name in ASSET_BADGES:
        encode(name, BADGE_QUALITY, BADGE)
    for name in DEPARTMENT_BACKDROPS:
        encode(name, BADGE_QUALITY, DEPARTMENT_BACKDROP)
    for name in CHROME:
        encode(name, BADGE_QUALITY, CHROME_WIDTH)
    encode(BACKDROP, BACKDROP_QUALITY, None)
    written = (
        len(BADGES) + len(SERVICE_BADGES) + len(PROGRAM_BADGES) + len(UI_BADGES) + len(ASSET_BADGES)
        + len(DEPARTMENT_BACKDROPS) + len(CHROME) + 1
    )
    print(f"wrote {written} files to {OUT_DIR.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
