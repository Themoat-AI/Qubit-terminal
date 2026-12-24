"""Checks on the air camera's files. Run: python -m pytest test_air.py"""
import json
from pathlib import Path

import numpy as np
from PIL import Image

WEB = Path(__file__).parent / "web"
load = lambda f: json.loads((WEB / f).read_text())
STOPS = load("route.json")["stops"]


def test_every_stop_has_weather_and_a_photo_entry():
    w, p = load("weather.json"), load("photos.json")
    assert len(w) == len(p["dates"]) == len(STOPS)
    a = np.array(w)
    assert a[:, 0].min() > -70 and a[:, 0].max() < 50          # roof, C
    assert a[:, 1].min() >= 0 and a[:, 2].max() < -20          # snow, cm; sleigh height, C


def test_photos_are_where_the_index_says():
    p = load("photos.json")
    n, px = p["side"] ** 2, p["px"]
    for i in range(5, len(STOPS), 97):
        a = np.asarray(Image.open(WEB / "air" / f"{i // n}.webp").convert("RGB"))
        x, y = i % p["side"] * px, i % n // p["side"] * px
        assert (a[y:y + px, x:x + px].std(axis=(0, 1)).max() > 6) == bool(p["dates"][i]), STOPS[i][0]


def test_infrared_frames_exist_and_line_up_with_the_map():
    d = load("infrared.json")
    m = lambda la: np.log(np.tan(np.pi / 4 + np.radians(la) / 2))
    def at(a, lat, lon):
        h, w = a.shape
        return float(a[int((m(d["lat"]) - m(lat)) / (2 * m(d["lat"])) * h), int((lon + 180) / 360 * w)])
    warm, cold = [], []
    for h in d["hours"]:
        a = np.asarray(Image.open(WEB / "air" / f"ir{h}.webp").convert("L"))
        assert a.shape == (1500, 2500)
        warm.append(at(a, 20, 38)); cold.append(at(a, 65, 120))     # Red Sea; Siberia
    assert np.median(warm) + 40 < np.median(cold)                   # bright is cold
