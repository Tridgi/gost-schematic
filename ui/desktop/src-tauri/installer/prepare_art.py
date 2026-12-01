"""Generate NSIS-compatible bitmaps from the four versioned R74 illustrations."""
from pathlib import Path
import hashlib
from PIL import Image, ImageOps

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
def main() -> None:
    OUTPUT.mkdir(exist_ok=True)
    for name, digest in EXPECTED.items():
        path = SOURCES / f"{name}.webp"
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise RuntimeError(f"R74 artwork hash mismatch: {name}")
        with Image.open(path) as source:
            image = source.convert("RGB")
            if image.size != (650, 870):
                raise RuntimeError(f"R74 artwork size mismatch: {name}")
            if name in ("welcome", "finish"):
                size = (164, 314)
                scaled = ImageOps.contain(image, size, Image.Resampling.LANCZOS)
                bitmap = Image.new("RGB", size, PAPER)
                bitmap.paste(scaled, ((size[0] - scaled.width) // 2, (size[1] - scaled.height) // 2))
            else:
                size = (150, 57)
                bitmap = ImageOps.fit(image, size, Image.Resampling.LANCZOS,
                                      centering=(0.5, 0.33 if name == "settings" else 0.68))
            output = OUTPUT / f"{name}.bmp"
            bitmap.save(output, format="BMP")
            with Image.open(output) as check:
                if check.size != size or check.mode != "RGB":
                    raise RuntimeError(f"R74 bitmap invalid: {name}")
            print(f"R74_ART {name} {size} {hashlib.sha256(output.read_bytes()).hexdigest()}")

if __name__ == "__main__":
    main()
