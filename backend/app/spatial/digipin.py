"""India Post DIGIPIN v2.0. Input is explicitly GeoJSON order, output is storage format."""

from math import floor

GRID = ("FC98", "J327", "K456", "LMPT")


def encode(lon: float, lat: float) -> str:
    if not (63.5 <= lon <= 99.5 and 2.5 <= lat <= 38.5):
        raise ValueError("Outside DIGIPIN grid")
    x, y, step = 63.5, 2.5, 36.0
    code = ""
    for _ in range(10):
        step /= 4
        col = min(3, max(0, floor((lon - x) / step)))
        row = min(3, max(0, floor((lat - y) / step)))
        code += GRID[3 - row][col]
        x += col * step
        y += row * step
    return code
