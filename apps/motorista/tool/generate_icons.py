"""Gera os ícones do launcher a partir de assets/brand/logo.png (executar só ao trocar a marca)."""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
res = root / "android/app/src/main/res"
logo = Image.open(root / "assets/brand/logo.png").convert("RGBA")
BACKGROUND = (10, 16, 28, 255)  # #0a101c, mesmo fundo do tema escuro do Union World
densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}

def fit(size, fraction):
    side = round(size * fraction)
    scaled = logo.resize((side, side), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.paste(scaled, ((size - side) // 2, (size - side) // 2), scaled)
    return canvas

for name, scale in densities.items():
    folder = res / f"mipmap-{name}"
    folder.mkdir(parents=True, exist_ok=True)
    # Primeiro plano adaptativo: 108dp, logo dentro da zona segura (66dp ≈ 61%).
    fit(round(108 * scale), 0.58).save(folder / "ic_launcher_foreground.png")
    # Ícone legado: 48dp, quadrado arredondado.
    size = round(48 * scale)
    base = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=round(size * 0.22), fill=255)
    base.paste(Image.new("RGBA", (size, size), BACKGROUND), (0, 0), mask)
    star = fit(size, 0.76)
    base.alpha_composite(star)
    base.save(folder / "ic_launcher.png")

any26 = res / "mipmap-anydpi-v26"
any26.mkdir(exist_ok=True)
(any26 / "ic_launcher.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n'
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
    '    <background android:drawable="@color/ic_launcher_background"/>\n'
    '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
    '</adaptive-icon>\n', encoding="utf-8")
(res / "values/colors.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
    '    <color name="ic_launcher_background">#0A101C</color>\n</resources>\n', encoding="utf-8")
print("ícones gerados")
