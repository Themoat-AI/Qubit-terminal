"""The air camera: real pictures of the Earth from above, for the whole planet.

python air.py infrared   hourly thermal mosaic of the globe (NOAA GMGSI); works at night
python air.py photos     a 10 km satellite photo under every stop (Copernicus Sentinel-2)
python air.py weather    temperature, snow and wind at each stop (NOAA GFS)
"""
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import requests

import data

OUT = Path(__file__).parent / "web"
S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com"
IR = "https://noaa-gmgsi-pds.s3.amazonaws.com"
PX, KM, SIDE = 224, 10, 8            # photo pixels, ground size, photos per sheet side
_local = threading.local()


def get(url, **kw):
    s = getattr(_local, "s", None) or requests.Session()
    _local.s = s
    for wait in (0.5, 2, None):
        try:
            r = s.get(url, timeout=30, **kw)
            if r.status_code in (200, 206):
                return r
            if r.status_code in (403, 404):
                return None
        except requests.RequestException:
            pass
        if wait:
            time.sleep(wait)
    return None


def listing(host, prefix):
    r = get(f"{host}/?list-type=2&delimiter=/&prefix={prefix}")
    return re.findall(r"<(?:Prefix|Key)>([^<]+)</", r.text) if r else []


def route():
    return json.loads((OUT / "route.json").read_text())


# ---------- satellite photos ----------
def scenes(lat, lon, year, wide=False):
    """Clearest recent Sentinel-2 scenes over a point, preferring its summer."""
    import mgrs
    names = []
    # Sentinel's tile for a point can carry the next latitude band's letter, or be the
    # neighbour whose 10 km overlap reaches it (from the west or the north)
    for dlat, dlon in ((0, 0), (0.08, 0), (0, -0.08 / np.cos(np.radians(lat)))):
        m = mgrs.MGRS().toMGRS(lat + dlat, lon + dlon, MGRSPrecision=0)
        zone, band, square = int(m[:-3]), "CDEFGHJKLMNPQRSTUVWX".index(m[-3]), m[-2:]
        names += [(zone, k, square) for k in (band, band + 1, band - 1) if 0 <= k < 20]
    for zone, k, square in dict.fromkeys(names):
        tile = f"sentinel-s2-l2a-cogs/{zone}/{'CDEFGHJKLMNPQRSTUVWX'[k]}/{square}"
        if len(listing(S2, tile + "/")) > 1:
            break
    else:
        return []
    months = [(year, 7), (year, 8), (year, 6), (year, 9), (year, 5)] if lat > 12 else \
             [(year, 2), (year, 1), (year - 1, 12), (year, 3), (year, 11)] if lat < -23 else \
             [(year, 2), (year, 8), (year, 1), (year, 7), (year - 1, 12), (year, 5)]
    if wide:                           # second try: any month of the last two years
        months = [(y, m) for y in (year, year - 1) for m in range(12, 0, -1)]
    best = []
    for y, mo in months:
        for f in listing(S2, f"{tile}/{y}/{mo}/")[1:]:
            name = f.rstrip("/").split("/")[-1]
            if not name.startswith("S2") or (j := get(f"{S2}/{f}{name}.json")) is None:
                continue
            p = j.json()["properties"]
            bad = p.get("eo:cloud_cover", 100) + p.get("s2:nodata_pixel_percentage", 100)
            best.append((bad, f"{S2}/{f}TCI.tif", p["datetime"][:10]))
        best.sort()
        if best and best[0][0] < (15 if wide else 6):
            break
    return best[:10 if wide else 4]


def photo(stop, year, wide=False):
    """(RGB picture, date) of the ground around one stop, or None."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.warp import transform
    from rasterio.windows import Window
    lat, lon = stop[2], stop[3]
    for _, url, date in scenes(lat, lon, year, wide):
        try:
            with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY=3,
                              CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif"), rasterio.open(url) as d:
                (x,), (y,) = transform("EPSG:4326", d.crs, [lon], [lat])
                r, c = d.index(x, y)
                if not (0 <= c < d.width and 0 <= r < d.height):
                    continue
                n = KM * 100                      # 10 m pixels; slide inside the tile at its edges
                w = Window(min(max(c - n // 2, 0), d.width - n), min(max(r - n // 2, 0), d.height - n), n, n)
                a = d.read((1, 2, 3), window=w, out_shape=(3, PX, PX), resampling=Resampling.average)
        except rasterio.errors.RasterioError:
            continue
        a = a.transpose(1, 2, 0)
        # skip pictures that are part empty or mostly cloud right here
        if (a.max(-1) == 0).mean() < 0.02 and (a.min(-1) > 215).mean() < (0.5 if wide else 0.35):
            return a, date
    return None


def photos(year):
    from PIL import Image
    stops = route()["stops"]
    folder = OUT / "air"
    store = data.CACHE / "photos"
    folder.mkdir(exist_ok=True); store.mkdir(parents=True, exist_ok=True)

    def one(i):
        s = stops[i]
        f = store / f"{s[2]}_{s[3]}.npz"           # keyed by place, so a new route can reuse it
        if f.exists():
            z = np.load(f)
            if z["a"].size or "tiles" in z:
                return (z["a"], str(z["date"])) if z["a"].size else None
        got = photo(s, year) or photo(s, year, wide=True)
        np.savez_compressed(f, a=got[0] if got else np.zeros(0, "u1"), date=got[1] if got else "", tiles=1)
        return got

    t, dates, n = time.time(), [], SIDE * SIDE
    todo = range(len(stops)) if len(sys.argv) < 3 else range(int(sys.argv[2]))
    with ThreadPoolExecutor(64) as ex:
        sheet = Image.new("RGB", (PX * SIDE, PX * SIDE), (12, 31, 87))
        for i, got in zip(todo, ex.map(one, todo)):
            if got:
                sheet.paste(Image.fromarray(got[0]), (i % SIDE * PX, i % n // SIDE * PX))
            dates.append(got[1] if got else None)
            if i % n == n - 1 or i == todo[-1]:
                sheet.save(folder / f"{i // n}.webp", quality=58, method=6)
                sheet = Image.new("RGB", (PX * SIDE, PX * SIDE), (12, 31, 87))
                if (i // n) % 8 == 0:
                    print(f"{i + 1} photos, {dates.count(None)} missing, {time.time() - t:.0f}s", flush=True)
    (OUT / "photos.json").write_text(json.dumps(dict(side=SIDE, px=PX, km=KM, dates=dates), separators=(",", ":")))
    print(f"{len(dates)} stops, {dates.count(None)} without a photo, {time.time() - t:.0f}s")


# ---------- infrared ----------
def infrared(year):
    """One picture per hour of the night so far. Web Mercator rows, 180W to 180E."""
    import io

    import h5py
    from PIL import Image
    (OUT / "air").mkdir(exist_ok=True)
    t0 = datetime(year, 12, 24, tzinfo=timezone.utc)

    def one(h):
        f = OUT / "air" / f"ir{h}.webp"
        if f.exists():
            return h
        t = t0 + timedelta(hours=h)
        keys = [k for k in listing(IR, f"GMGSI_LW/{t:%Y/%m/%d/%H}/") if k.endswith(".nc")]
        r = get(f"{IR}/{keys[-1]}") if keys else None
        if r is None:
            return None
        with h5py.File(io.BytesIO(r.content)) as d:
            a = np.clip(d["data"][0], 0, 255).astype("u1")
        Image.fromarray(a).resize((2500, 1500), Image.BOX).save(f, quality=62, method=6)
        return h

    with ThreadPoolExecutor(6) as ex:
        hours = [h for h in ex.map(one, range(6, 38)) if h is not None]
    (OUT / "infrared.json").write_text(json.dumps(dict(hours=hours, lat=72.7261)))
    print("infrared hours after 00 UTC Dec 24:", hours)


# ---------- weather at each stop ----------
def weather(year):
    """Air on the roof, snow on the ground, air at sleigh height, and wind on the way in."""
    import eccodes

    import plan
    stops = route()["stops"]
    sky, _ = data.sky(year)
    want = {"roof": ":TMP:2 m above ground:", "high": ":TMP:250 mb:", "snow": ":SNOD:surface:"}

    def step(i):
        valid = datetime(year, 12, 24, 6, tzinfo=timezone.utc) + timedelta(hours=3 * i)
        run = datetime.strptime(str(np.load(data.CACHE / f"gfs_{valid:%Y%m%d%H}.npz")["run"]),
                                "%Y-%m-%d %HZ").replace(tzinfo=timezone.utc)
        url = (f"{data.GFS}/gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.1p00."
               f"f{int((valid - run).total_seconds() // 3600):03d}")
        idx, out = get(url + ".idx").text.splitlines(), {}
        for k, tag in want.items():
            q = next(q for q, l in enumerate(idx) if tag in l)
            a, b = int(idx[q].split(":")[1]), int(idx[q + 1].split(":")[1]) - 1
            h = eccodes.codes_new_from_message(get(url, headers={"Range": f"bytes={a}-{b}"}).content)
            eccodes.codes_set(h, "missingValue", 0)
            out[k] = eccodes.codes_get_values(h).reshape(181, 360)
            eccodes.codes_release(h)
        return out

    with ThreadPoolExecutor(13) as ex:
        steps = list(ex.map(step, range(13)))
    P = np.vstack([[0, 0, 1.0], plan.xyz(np.array([s[2] for s in stops]), np.array([s[3] for s in stops]))])
    rows = []
    for i, s in enumerate(stops):
        k = int(np.clip(round((s[7] - plan.T0) / 10800), 0, 12))
        at = (round(90 - s[2]), round(s[3]) % 360)
        _, al, cr = plan.leg_wind(P, i, i + 1, sky["u"], sky["v"], s[6])
        rows.append([round(steps[k]["roof"][at] - 273.15), round(steps[k]["snow"][at] * 100),
                     round(steps[k]["high"][at] - 273.15), round(al * 3600), round(abs(cr) * 3600)])
    body = ",\n".join(json.dumps(r, separators=(",", ":")) for r in rows)
    (OUT / "weather.json").write_text(f"[\n{body}\n]\n")
    a = np.array(rows)
    print("roof C, snow cm, high C, tailwind, crosswind km/h:", a.min(0), np.median(a, 0), a.max(0))


if __name__ == "__main__":
    year = route()["meta"]["year"]
    {"photos": photos, "infrared": infrared, "weather": weather}[sys.argv[1]](year)
