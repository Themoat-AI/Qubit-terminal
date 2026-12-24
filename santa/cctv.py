"""Look for Santa on live London street cameras (Transport for London JamCams).

python cctv.py                 scan every camera once, write web/cameras.json
python cctv.py --watch 10      scan again every 10 minutes
python cctv.py --folder clips  look through your own videos and photos instead

Each clip is deleted as soon as it has been read. Only the few frames shown on the
page are kept, until the next scan. Nobody is identified: the only question asked of a
picture is whether it looks like Santa Claus.
"""
import argparse
import json
import os
import tempfile
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

for _v in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS"):   # one process per core instead
    os.environ.setdefault(_v, "1")
import cv2
import numpy as np

import eyes

FEED = "https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk"
OUT = Path(__file__).parent / "web"
FRAMES, BOX, CROPS, SHOW = 6, 112, 2, 6
THRESHOLD = 3.0       # Santa score needed for a sighting...
JUMP = 3.0            # ...and how far above what this camera normally scores
FIT = 1.0             # and how well a tighter look must fit "santa claus" on its own
HISTORY = eyes.CACHE / "camera_scores.json"
_eyes = None


def fetch(url):
    try:
        with urllib.request.urlopen(url, timeout=25) as r:
            return r.read()
    except OSError:
        return None


def cameras():
    feed = json.loads(fetch(f"{FEED}/data.json"))
    return [c for c in feed["cameras"] if c["available"]]


def read_clip(data):
    """A few evenly spaced RGB frames from an MP4 or a still picture."""
    if not data:
        return []
    still = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR) if data[4:8] != b"ftyp" else None
    if still is not None:
        got = [still]
    else:
        got = []
        with tempfile.NamedTemporaryFile(suffix=".mp4") as tmp:     # gone once decoded
            tmp.write(data); tmp.flush()
            cap = cv2.VideoCapture(tmp.name)
            while (f := cap.read())[0]:
                got.append(f[1])
            cap.release()
        got = [got[i] for i in np.unique(np.linspace(0, len(got) - 1, FRAMES).astype(int))] if got else []
    return [cv2.cvtColor(f, cv2.COLOR_BGR2RGB) for f in got]


def views(frames, street=True):
    """The whole scene plus the two patches most worth a close look: things that move,
    and strong red. Returns 224x224 pictures and the (frame, x, y, size) of each."""
    F = np.stack(frames).astype("f4")
    _, h, w, _ = F.shape
    box = min(BOX, h, w) if street else min(h, w) * 2 // 3
    move = np.abs(F - np.median(F, 0)).max(-1)
    red = np.clip(F[..., 0] - np.maximum(F[..., 1], F[..., 2]) - 30, 0, 90)
    heat = np.clip(move - 12, 0, 60) + 1.5 * red
    if street:                                    # captions and logo
        heat[:, :36] = 0; heat[:, -18:] = 0
    mid = len(F) // 2
    where = [(mid, 0, 0, 0)]
    score = np.stack([cv2.blur(a, (box, box), borderType=cv2.BORDER_CONSTANT) for a in heat])
    r = box // 2
    score[:, :r] = score[:, h - r:] = -1; score[:, :, :r] = score[:, :, w - r:] = -1
    for _ in range(CROPS):
        k, y, x = np.unravel_index(score.argmax(), score.shape)
        if score[k, y, x] <= 0:
            break
        where.append((int(k), int(x - r), int(y - r), box))
        score[:, max(0, y - r):y + r, max(0, x - r):x + r] = -1
    pics = [frames[k] if not s else frames[k][y:y + s, x:x + s] for k, x, y, s in where]
    return np.stack([cv2.resize(p, (224, 224), interpolation=cv2.INTER_LINEAR if p.shape[0] < 224
                                else cv2.INTER_AREA) for p in pics]), where


def judge(clips, street=True):
    """[(best score, what else it looks like, (frame, x, y, size))] for a few clips at once."""
    global _eyes
    _eyes = _eyes or eyes.Eyes()
    V = [views(c, street) for c in clips]
    score, other, _ = _eyes.look(np.concatenate([v[0] for v in V]))
    out, a = [], 0
    for pics, where in V:
        q = a + int(score[a:a + len(pics)].argmax())
        out.append((float(score[q]), eyes.OTHER[other[q]], where[q - a]))
        a += len(pics)
    return out


def closer(frame, box):
    """A second, tighter look around a promising patch, at two zoom levels. Santa gets
    clearer up close; buses, vans and glare stop looking like him."""
    x, y, s = box
    h, w = frame.shape[:2]
    if s:
        half, most = s // 2, s * 3 // 4
        spots = [(x + i, y + j, half) for j in (0, half // 2, half) for i in (0, half // 2, half)]
        spots += [(x + i, y + j, most) for j in (0, s - most) for i in (0, s - most)]
    else:                                         # the scene as a whole scored: search all of it
        spots = [(i, j, 84) for j in (36, 78, 120, 186) for i in (0, 67, 134, 201, 268)]
    pics = [cv2.resize(frame[min(y, h - k):, min(x, w - k):][:k, :k], (224, 224)) for x, y, k in spots]
    score, _, fit = _eyes.look(np.stack(pics))
    q = int(np.minimum(score, fit + 7).argmax())
    return float(score[q]), float(fit[q])


def confirm(jpg, box):
    """Margin of the second look: zero or more keeps the sighting."""
    global _eyes
    _eyes = _eyes or eyes.Eyes()
    score, fit = closer(read_clip(jpg)[0], box)
    return round(min(score - THRESHOLD, fit - FIT), 2)


def sighting(score, old):
    """(usual score, margin) given this camera's earlier scores. The margin is how far
    past both tests the score is: zero or more is a sighting."""
    if len(old) < 2:                              # too little history to know what is normal
        return None, round(min(score - THRESHOLD, -2.0), 2)
    usual = round(float(np.median(old)), 2)
    return usual, round(min(score - THRESHOLD, score - usual - JUMP), 2)


def _camera(c):
    frames = read_clip(fetch(f"{FEED}/{c['id']}.mp4"))
    if not frames:
        return None
    (score, other, at), = judge([frames])
    ok, jpg = cv2.imencode(".jpg", cv2.cvtColor(frames[at[0]], cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, 80])
    return dict(id=c["id"], name=" ".join(c["title"].split()), lat=c["lat"], lon=c["lng"],
                seen=c["created"], score=round(score, 2), other=other, box=at[1:]), jpg.tobytes()


def scan(pool):
    began = datetime.now(timezone.utc)
    got = [r for r in pool.map(_camera, cameras(), chunksize=4) if r]
    # The cameras never move, so a lit shop front that looks a bit like Santa looks
    # that way every time. Only a jump above a camera's own usual score is a sighting.
    past = json.loads(HISTORY.read_text()) if HISTORY.exists() else {}
    for c, _ in got:
        old = past.setdefault(c["id"], [])
        c["usual"], c["margin"] = sighting(c["score"], old)
        past[c["id"]] = (old + [c["score"]])[-9:]
    HISTORY.write_text(json.dumps(past))
    maybe = [(c, jpg) for c, jpg in got if c["margin"] >= 0]
    for (c, _), m in zip(maybe, pool.map(confirm, [j for _, j in maybe], [c["box"] for c, _ in maybe])):
        c["margin"] = min(c["margin"], m)
    for c, _ in got:
        c["hit"] = c["margin"] >= 0
    got.sort(key=lambda r: -r[0]["margin"])
    folder = OUT / "cams"
    folder.mkdir(parents=True, exist_ok=True)
    for f in folder.glob("*.jpg"):
        f.unlink()
    for i, (c, jpg) in enumerate(got[:SHOW]):
        c["img"] = f"cams/{i}.jpg"
        (OUT / c["img"]).write_bytes(jpg)
    rows = ",\n".join(json.dumps(c, ensure_ascii=False, separators=(",", ":")) for c, _ in got)
    part = OUT / "cameras.part"
    part.write_text(f'{{"scanned":"{began:%Y-%m-%dT%H:%M:%SZ}","scans":{max(map(len, past.values()))},"cameras":[\n{rows}\n]}}\n')
    part.replace(OUT / "cameras.json")
    took = (datetime.now(timezone.utc) - began).total_seconds()
    hits = sum(c["hit"] for c, _ in got)
    print(f"{began:%H:%M}Z  {len(got)} cameras in {took:.0f}s, {len(maybe)} second looks, {hits} sightings, "
          f"top {got[0][0]['name']} {got[0][0]['margin']:+.1f}", flush=True)


def folder(path):
    for f in sorted(Path(path).iterdir()):
        frames = read_clip(f.read_bytes()) if f.is_file() else []
        if frames:
            (score, other, _), = judge([frames], street=False)
            print(f"{'SANTA ' if score >= THRESHOLD else '      '}{score:+6.1f}  {f.name}  "
                  + ("" if score >= THRESHOLD else f"(more like {other})"))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--watch", type=float, metavar="MIN")
    ap.add_argument("--scans", type=int, help="stop --watch after this many scans")
    ap.add_argument("--folder")
    a = ap.parse_args()
    if a.folder:
        return folder(a.folder)
    global _eyes
    _eyes = eyes.Eyes()                           # loaded once, shared by the workers
    import multiprocessing as mp
    with ProcessPoolExecutor(os.cpu_count() + 2, mp_context=mp.get_context("fork")) as pool:
        done = 0
        while True:
            t = time.time()
            scan(pool)
            if not a.watch:
                break
            done += 1
            if done == a.scans:
                break
            time.sleep(max(0, a.watch * 60 - (time.time() - t)))


if __name__ == "__main__":
    main()
