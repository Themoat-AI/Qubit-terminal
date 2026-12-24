# Santa tracker

A live Christmas Eve tracker. The route is planned with real towns, real child
populations and tonight's real wind; the page then has to find the sleigh from
noisy sensors, as a real tracker would.

## Watch it

```bash
cd santa/web && python -m http.server 8000
```

Open http://localhost:8000.

## Plan a new year

```bash
pip install -r santa/requirements.txt
```

```bash
python santa/build.py --year 2027 && node santa/evaluate.js 70
```

Run it on December 24 (UTC): the wind forecast only reaches the end of the night
once that morning's NOAA runs are out, and old runs are eventually removed.

## How it works

| Step | File | What it does |
|---|---|---|
| Data | `data.py` | 147,283 GeoNames towns; UN WPP 2024 children aged 0-12 per country, shared out by town population; NOAA GFS 250 hPa wind and cloud cover |
| Stops | `plan.py` | Groups towns within 130 km that share a clock into 3,803 stops |
| Route | `plan.py` | Travelling salesman with time windows (21:00 to 05:00 local) and direction-dependent flight times. Simulated annealing with 2-opt and Or-opt moves, prefix sums for tour length and slack times for bedtimes. It lowers the sleigh's speed until no order works |
| Tracking | `web/tracker.js` | Particle filter, 1,200 guesses, over infrared (blocked by real cloud) and radar (short range, airborne only), with false alarms |
| Page | `web/app.js` | Globe, town search, time slider, close-up of the filter at work |

## Results for 2026

| Route | Speed needed |
|---|---|
| Time zone by time zone | 160,189 km/h |
| Always the quickest next stop | 84,040 km/h |
| Optimised | 46,308 km/h |

`evaluate.js` scores the filter over 16,792 ticks from eight parts of the night:
the median error is 8.5 km, against 57.3 km for the latest sighting alone. Its 90%
circle holds the sleigh 93.6% of the time. It names the next stop correctly 78% of
the time while saying it is 76% sure.

## What is real and what is not

- Simulated: the sleigh, which follows the planned route exactly, and its sensors.
- Assumed: nine hours of rooftop time in total, shared by the square root of the
  children at each stop; 130 km stops; every sensor error size.
- The filter is not told the route. It does know the stops, bedtimes, approximate
  speed and rooftop times, and, when the page opens, which stops are already done.
- Annealing finds a good route, not a proven best one. Separate runs land within
  about 1.5% of each other.

## Tests

```bash
cd santa && python -m pytest test_santa.py
```

## Santa cams

`cctv.py` looks for Santa on about 820 live London street cameras, published as open
data by Transport for London. No private cameras are used and nobody is identified.

```bash
cd santa && python cctv.py --watch 10
```

That scans every ten minutes and updates the page if you have it open locally. The
first run downloads a 755 MB model. A scan takes several minutes on four cores. To
try your own doorbell clips or photos, use `python cctv.py --folder path/to/clips`.

1. Take six frames from each clip. Crop the two patches with the most movement and red.
2. `eyes.py` runs Google's SigLIP B/16 image-text model in plain NumPy and compares
   each picture with "santa claus" and with what a street camera usually shows.
3. Each camera is compared with its own earlier scores. A lit shop front that looks
   a bit like Santa looks that way every time, so only a sudden jump counts.
4. A jump gets a second, tighter look. Buses, vans and glare mostly fail it.

It takes three scans before a camera can report a sighting. The model can't tell
Santa from a person in a good costume.

| Check | Result |
|---|---|
| Open Images photos labelled as Santa, recognised | 73% of 70 |
| Santa photos shrunk and planted in real camera frames, found after both looks | 60% of 50 |
| Photos of ordinary people mistaken for him | 0 of 200 |
| Lookalikes (garden gnomes, Saint Nicholas) mistaken for him | 14% of 42 |

The planted Santas are pasted-in photos, so a real figure in motion may be harder.
On live scans of about 829 cameras, one look alone gave six false alarms and the final
settings gave none (one scan each). Expect an occasional red bus: check the frame.

## Air camera and flight report

The air camera shows two real pictures of wherever it points. It follows Santa, or
looks at any town you search for or any spot you tap on the globe.

| View | Source | Coverage |
|---|---|---|
| Heat camera | NOAA GMGSI, a mosaic of weather satellites, one picture an hour | Everywhere between 72.7 degrees north and south |
| Close-up photo | Copernicus Sentinel-2, 10 km across, clearest recent pass | 3,632 of the 3,803 stops |

```bash
python air.py infrared   # run again each hour of the night for newer heat pictures
```

```bash
python air.py photos && python air.py weather   # after planning a new route
```

The heat pictures are close to live; the close-ups are daytime photos from earlier
in the year. Neither can show a sleigh, so the page draws him in.

The flight report explains 16 numbers for any stop. Wind, temperature, snow and
cloud are NOAA forecasts. Present weight (1 kg) and one-second braking are guesses,
and the page says so.
