"""Turns the frames from scripts/capture-readme.mjs into GIFs, keeping their real timing.

Usage: python scripts/make-gif.py   (needs Pillow: pip install pillow)
"""

from itertools import pairwise
from pathlib import Path

from PIL import Image

FRAMES = Path("test-results/readme")
OUT = Path("docs/media")


def make(name: str, width: int, colors: int = 128, seconds: float = 60) -> None:
    files, times = [], []
    for f in sorted((FRAMES / name).glob("*.jpg")):
        at = int(f.stem.split("-")[1])
        # About 15 frames a second keeps the file small and still looks smooth.
        if at > seconds * 1000:
            break
        if not times or at - times[-1] >= 66:
            files.append(f)
            times.append(at)
    durations = [max(40, b - a) for a, b in pairwise(times)] + [2500]
    frames = []
    for f in files:
        image = Image.open(f).convert("RGB")
        image = image.resize(
            (width, round(image.height * width / image.width)), Image.LANCZOS
        )
        frames.append(image.quantize(colors=colors, method=Image.Quantize.MEDIANCUT))
    target = OUT / f"{name}.gif"
    frames[0].save(
        target,
        save_all=True,
        append_images=frames[1:],
        duration=durations,
        loop=0,
        optimize=True,
        disposal=1,
    )
    seconds = sum(durations) / 1000
    print(
        f"{target}: {len(frames)} frames, {seconds:.1f} s, {target.stat().st_size / 1e6:.1f} MB"
    )


make("run", 960)
make("stress", 720, 96, seconds=7)
