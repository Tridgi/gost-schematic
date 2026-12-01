"""Generate NSIS-compatible bitmaps from the four versioned R74 illustrations."""
import hashlib
from pathlib import Path

from PIL import Image, ImageChops, ImageOps

ROOT = Path(__file__).resolve().parent
SOURCES = ROOT / "preview" / "art"
OUTPUT = ROOT / "generated"
EXPECTED = {
    "welcome": "7c9d3fae238a381043f89c805522416091b3ffc68533f874a1f2f86d60429731",
    "settings": "f355fee54fbdbfd53ad3229682ae165a8210650f15f87ab5fd21a70746b19e23",
    "install": "6063cedda5d4d2db1dfe240a6c57c49552536d0c78a3f400ca13d38dc3491923",
    "finish": "ccd510e04718b70002da6536b91122e4bff3f331ba4a462f2f7fca469b5deade",
}
PAPER = (215, 224, 221)
SHIPYARD_BLOB = "6ef00392eb520fb7eba953e387f88da112ac1b5a"


def smoothstep(value: float) -> float:
    x = max(0.0, min(1.0, value))
    return x * x * (3 - 2 * x)


def fade_mask(size: tuple[int, int], *, vertical: bool = False) -> Image.Image:
    width, height = size
    length = height if vertical else width
    ramp = [
        round(255 * smoothstep(index / max(1, length - 1) / (0.8 if vertical else 0.43)))
        for index in range(length)
    ]
    strip = Image.new("L", (1, height) if vertical else (width, 1))
    strip.putdata(ramp)
    return strip.resize(size)


def compose(image: Image.Image, shipyard: Image.Image, size: tuple[int, int]) -> Image.Image:
    """Same cold paper and left-edge fade as approved Ambient preview."""
    width, height = size
    paper = Image.new("RGB", size, PAPER)
    skyline = ImageOps.fit(shipyard, size, Image.Resampling.LANCZOS, centering=(0.5, 0.65))
    skyline = Image.blend(paper, ImageChops.multiply(paper, skyline), 0.20)
    paper = Image.composite(skyline, paper, fade_mask(size, vertical=True))
    hero = ImageOps.fit(image, size, Image.Resampling.LANCZOS, centering=(0.5, 0.44))
    result = Image.composite(ImageChops.multiply(paper, hero), paper, fade_mask(size))
    result = Image.composite(result, Image.new("RGB", size, PAPER), fade_mask(size))
    if any(result.getpixel((0, y)) != PAPER for y in range(height)):
        raise RuntimeError("R74 ambient seam")
    if result.size != (width, height):
        raise RuntimeError("R74 ambient size")
    return result


def main() -> None:
    OUTPUT.mkdir(exist_ok=True)
    data = (SOURCES / "shipyard.webp").read_bytes()
    blob = hashlib.sha1(f"blob {len(data)}\0".encode() + data, usedforsecurity=False).hexdigest()
    if blob != SHIPYARD_BLOB:
        raise RuntimeError("R74 shipyard artwork hash mismatch")
    with Image.open(SOURCES / "shipyard.webp") as source:
        shipyard = source.convert("RGB")
    for name, digest in EXPECTED.items():
        path = SOURCES / f"{name}.webp"
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise RuntimeError(f"R74 artwork hash mismatch: {name}")
        with Image.open(path) as source:
            image = source.convert("RGB")
            if image.size != (650, 870):
                raise RuntimeError(f"R74 artwork size mismatch: {name}")
            size = (250, 314)
            bitmap = compose(image, shipyard, size)
            output = OUTPUT / f"{name}.bmp"
            bitmap.save(output, format="BMP")
            with Image.open(output) as check:
                if check.size != size or check.mode != "RGB":
                    raise RuntimeError(f"R74 bitmap invalid: {name}")
            print(f"R74_AMBIENT_ART {name} {size} {hashlib.sha256(output.read_bytes()).hexdigest()}")
            if name == "settings":
                compose(image, shipyard, (150, 57)).save(OUTPUT / "header.bmp", format="BMP")


if __name__ == "__main__":
    main()
