"""Gera os ícones do launcher a partir de assets/brand/symbol.png (executar só ao trocar a marca).

O símbolo vem do logotipo oficial do Union World (public/assets/union), recortado sem o texto e
sem alterar formas, cores ou degradês. O ícone adaptativo usa fundo branco e mantém o símbolo
dentro da zona segura de 66 dp (círculo central do quadro de 108 dp).
"""
from pathlib import Path
from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
res = root / "android/app/src/main/res"
symbol = Image.open(root / "assets/brand/symbol.png").convert("RGBA")
BACKGROUND = (255, 255, 255, 255)  # mesmo valor de @color/ic_launcher_background
densities = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def fit(size, fraction):
    """Símbolo centralizado num quadro `size`, ocupando `fraction` do lado maior (sem distorcer)."""
    target = round(size * fraction)
    ratio = target / max(symbol.size)
    scaled = symbol.resize((max(1, round(symbol.width * ratio)), max(1, round(symbol.height * ratio))), Image.LANCZOS)
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.paste(scaled, ((size - scaled.width) // 2, (size - scaled.height) // 2), scaled)
    return canvas


for name, scale in densities.items():
    folder = res / f"mipmap-{name}"
    folder.mkdir(parents=True, exist_ok=True)
    # Primeiro plano adaptativo: quadro 108 dp; o símbolo (quase circular) cabe nos 66 dp seguros.
    fit(round(108 * scale), 0.56).save(folder / "ic_launcher_foreground.png")
    # Ícone legado: 48 dp, quadrado arredondado.
    size = round(48 * scale)
    base = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size - 1, size - 1), radius=round(size * 0.22), fill=255)
    base.paste(Image.new("RGBA", (size, size), BACKGROUND), (0, 0), mask)
    base.alpha_composite(fit(size, 0.78))
    base.save(folder / "ic_launcher.png")

any26 = res / "mipmap-anydpi-v26"
any26.mkdir(exist_ok=True)
(any26 / "ic_launcher.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n'
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
    '    <background android:drawable="@color/ic_launcher_background"/>\n'
    '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
    '</adaptive-icon>\n', encoding="utf-8")
print("ícones gerados")
