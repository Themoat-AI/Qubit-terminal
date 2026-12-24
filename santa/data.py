"""Real-world inputs: where the children are, and what the sky is doing.

* towns     GeoNames, every place with 1,000+ people (via geonamescache)
* children  UN World Population Prospects 2024, ages 0-12, by country and year
* sky       NOAA GFS forecast: 250 hPa wind (sleigh altitude) and cloud cover
"""
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np

CACHE = Path(__file__).parent / "cache"
WPP = "https://raw.githubusercontent.com/PPgp/wpp2024/main/data/popprojAge1dt.rda"
GFS = "https://noaa-gfs-bdp-pds.s3.amazonaws.com"
MAX_AGE = 12


def _get(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()


def children_by_country(year):
    """{ISO numeric code: children aged 0-12} from the UN medium projection."""
    out = CACHE / f"children_{year}.csv"
    if not out.exists():
        import pyreadr
        rda = CACHE / "popprojAge1dt.rda"
        if not rda.exists():
            rda.write_bytes(_get(WPP))
        df = next(iter(pyreadr.read_r(str(rda)).values()))
        df = df[(df.year.astype(int) == year) & (df.age.astype(int) <= MAX_AGE)]
        # WPP counts are in thousands
        df["kids"] = (df.popM + df.popF) * 1000
        df.groupby("country_code")["kids"].sum().round().to_csv(out)
    rows = out.read_text().splitlines()[1:]
    return {int(float(a)): float(b) for a, b in (r.split(",") for r in rows)}


def towns(year):
    """Structured array of towns; children are spread by town population so that
    each country adds up to its UN total."""
    import geonamescache
    gc = geonamescache.GeonamesCache(min_city_population=1000)
    iso = {c["iso"]: c["isonumeric"] for c in gc.get_countries().values()}
    kids = children_by_country(year)
    eve = datetime(year, 12, 24, 12, tzinfo=timezone.utc)
    offset = {}
    rows = []
    for c in gc.get_cities().values():
        if c["population"] < 1000 or not c["timezone"]:
            continue
        tz = c["timezone"]
        if tz not in offset:
            offset[tz] = eve.astimezone(ZoneInfo(tz)).utcoffset().total_seconds() / 3600
        rows.append((c["name"], c["countrycode"], c["latitude"], c["longitude"],
                     c["population"], offset[tz], 0.0,
                     c["admin1code"] if c["countrycode"] == "US" else ""))
    t = np.array(rows, dtype=[("name", "U80"), ("cc", "U2"), ("lat", "f8"), ("lon", "f8"),
                              ("pop", "f8"), ("utc", "f8"), ("kids", "f8"),
                              ("state", "U2")])
    for cc in np.unique(t["cc"]):
        m = t["cc"] == cc
        # territories the UN does not list fall back to the world share, about 1 in 5
        total = kids.get(iso.get(cc), 0.2 * t["pop"][m].sum())
        t["kids"][m] = total * t["pop"][m] / t["pop"][m].sum()
    return t


FIELDS = {"u": ":UGRD:250 mb:", "v": ":VGRD:250 mb:", "cloud": ":TCDC:entire atmosphere:"}


def _gfs_step(valid):
    """Newest GFS run that covers `valid`, reading only the three fields needed."""
    f = CACHE / f"gfs_{valid:%Y%m%d%H}.npz"
    if f.exists():
        z = np.load(f)
        return {k: z[k] for k in FIELDS}, str(z["run"])
    now = datetime.now(timezone.utc)
    run = min(valid, now).replace(minute=0, second=0, microsecond=0)
    run = run.replace(hour=run.hour // 6 * 6)
    for _ in range(12):
        lead = int((valid - run).total_seconds() // 3600)
        url = (f"{GFS}/gfs.{run:%Y%m%d}/{run:%H}/atmos/"
               f"gfs.t{run:%H}z.pgrb2.1p00.f{lead:03d}")
        try:
            idx = _get(url + ".idx").decode().splitlines()
            break
        except urllib.error.HTTPError:
            run -= timedelta(hours=6)      # not published yet: use the run before
    else:
        raise RuntimeError(f"no GFS run covers {valid}")
    import eccodes
    got = {}
    for key, tag in FIELDS.items():
        i = next(i for i, l in enumerate(idx) if tag in l and "ave" not in l)
        a, b = int(idx[i].split(":")[1]), int(idx[i + 1].split(":")[1]) - 1
        h = eccodes.codes_new_from_message(_get(url, {"Range": f"bytes={a}-{b}"}))
        got[key] = eccodes.codes_get_values(h).reshape(181, 360).astype("f4")
        eccodes.codes_release(h)
    np.savez_compressed(f, run=f"{run:%Y-%m-%d %H}Z", **got)
    return got, f"{run:%Y-%m-%d %H}Z"


def sky(year):
    """Wind and cloud every 3 h from 06Z Dec 24 to 18Z Dec 25 (lat 90..-90, lon 0..359)."""
    t0 = datetime(year, 12, 24, 6, tzinfo=timezone.utc)
    with ThreadPoolExecutor(8) as ex:
        steps = list(ex.map(_gfs_step, [t0 + timedelta(hours=3 * i) for i in range(13)]))
    return ({k: np.stack([s[0][k] for s in steps]) for k in FIELDS},
            sorted({s[1] for s in steps}))


def load(year):
    CACHE.mkdir(exist_ok=True)
    return towns(year), *sky(year)
