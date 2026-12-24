"""Plan the night: python build.py [--year 2026] [--seconds 40]"""
import argparse
import base64
import json
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

import data
import plan

OUT = Path(__file__).parent / "web"


def problem(year):
    t, sky, runs = data.load(year)
    lead, owner = plan.make_stops(t)
    kids = np.bincount(owner, t["kids"])
    utc = t["utc"][lead]
    # node 0 is the North Pole
    lat = np.r_[90.0, t["lat"][lead]]; lon = np.r_[0.0, t["lon"][lead]]
    op = np.r_[0.0, (plan.BED - utc) * 3600]
    sv = np.r_[0.0, np.sqrt(kids)]
    sv = 1 + sv * (plan.DROP_HOURS * 3600 - len(lead)) / sv.sum(); sv[0] = 0
    cl = op + (24 + plan.DAWN - plan.BED) * 3600 - sv      # latest start
    op[0] = op[1:].min() - 3600; cl[0] = 1e9
    return dict(t=t, sky=sky, runs=runs, lead=lead, owner=owner, kids=kids, utc=np.r_[99.0, utc],
                lat=lat, lon=lon, P=plan.xyz(lat, lon), op=op, cl=cl, sv=sv)


def chain(args):
    """One annealing chain: keep asking for a slower sleigh until time runs out."""
    seed, budget, f, tour = args
    z = np.load(f)
    D, A, C, op, cl, sv, near, P, U, V = (z[k] for k in "D A C op cl sv near P U V".split())
    end = time.time() + budget
    v = plan.slowest(tour, P, op, cl, sv, U, V)
    best = (v, tour)
    v, rate, hot = min(best[0] * 0.7, 13.0), 0, 25.0
    shares = [0.5, 0.5, 0.6, 1.0]              # of the time left, round by round
    while (left := end - time.time()) > 2:
        T = plan.time_matrix(D, A, C, v)
        # size each round from the measured speed of the last one
        share = shares.pop(0) if rate and shares else 1.0
        iters = int(max(rate * left * share, 2e5)) if rate else 300_000
        s = time.time()
        tour, _ = plan.anneal(tour.copy(), T, op, cl, sv, near, iters, hot, 0.1, 100.0, seed)
        dt = time.time() - s
        got = plan.slowest(tour, P, op, cl, sv, U, V)
        print(f"  chain {seed}: {iters/1e6:5.1f}M moves in {dt:3.0f}s at {v*3600:6.0f} km/h -> needs {got*3600:7.0f}", flush=True)
        if got < best[0]:
            best = (got, tour)
        if rate:
            hot = 8.0
        v, rate, seed = min(best[0] * 0.97, 13.0), iters / dt, seed + 100
    return best


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--year", type=int, default=2026)
    ap.add_argument("--seconds", type=float, default=45, help="search time per chain")
    ap.add_argument("--chains", type=int, default=4)
    a = ap.parse_args()
    s = time.time()
    p = problem(a.year)
    U, V = p["sky"]["u"], p["sky"]["v"]
    P, op, cl, sv = p["P"], p["op"], p["cl"], p["sv"]
    n = len(P)
    print(f"{len(p['t']):,} towns, {p['kids'].sum()/1e9:.2f}bn children, {n-1:,} stops [{time.time()-s:.0f}s]")
    D, A, C = plan.legs(P, U, V, op + 4 * 3600)
    near = np.argpartition(D + np.eye(n, dtype="f4") * 1e9, 12, axis=1)[:, :12]
    near = np.where(near == 0, near[:, ::-1], near)       # never "next to the Pole"
    near[near == 0] = 1

    sweep = plan.zone_sweep(p["lat"], p["utc"])
    v_sweep = plan.slowest(sweep, P, op, cl, sv, U, V)
    v_near, near_tour = np.inf, None
    for v in np.geomspace(5, 45, 12)[::-1]:
        tr, _ = plan.nearest_open(plan.time_matrix(D, A, C, v), op, cl, sv)
        got = plan.slowest(tr, P, op, cl, sv, U, V)
        if got < v_near: v_near, near_tour = got, tr
    print(f"baselines: zone sweep {v_sweep*3600:,.0f} km/h, nearest open {v_near*3600:,.0f} km/h [{time.time()-s:.0f}s]")

    f = data.CACHE / "problem.npz"
    np.savez(f, D=D, A=A, C=C, op=op, cl=cl, sv=sv, near=near, P=P, U=U, V=V)
    starts = [near_tour] * a.chains
    with ProcessPoolExecutor(a.chains) as ex:
        res = list(ex.map(chain, [(i, a.seconds, f, starts[i]) for i in range(a.chains)]))
    f.unlink()
    v, tour = min(res, key=lambda r: r[0])
    print("chains:", [round(r[0] * 3600) for r in res])
    export_clouds(p["sky"]["cloud"])
    export(a.year, p, tour, v, v_sweep, v_near)
    print(f"done in {time.time()-s:.0f}s")


def export_clouds(cloud):
    """Cloud cover on a 2-degree grid every 3 h, one byte per cell, for the globe."""
    c = np.round(cloud[:, :180:2, ::2]).astype("u1")
    (OUT / "clouds.json").write_text(json.dumps(dict(
        steps=c.shape[0], rows=c.shape[1], cols=c.shape[2], first_s=plan.T0, every_s=10800,
        data=base64.b64encode(c.tobytes()).decode())))


def export_towns(p, tour):
    rank = np.empty(len(p["P"]), int); rank[tour] = np.arange(len(p["P"])) - 1
    order = np.argsort(-p["t"]["pop"], kind="stable")
    with open(OUT / "towns.csv", "w") as f:
        f.write("name,cc,lat,lon,stop,state\n")
        for i in order:
            c = p["t"][i]
            f.write(f"{str(c['name']).replace(',', ' ')},{c['cc']},{c['lat']:.2f},{c['lon']:.2f},"
                    f"{rank[p['owner'][i] + 1]},{c['state']}\n")


def export(year, p, tour, v, v_sweep, v_near):
    P, op, cl, sv = p["P"], p["op"], p["cl"], p["sv"]
    U, V, t = p["sky"]["u"], p["sky"]["v"], p["t"]
    arr, st, dep, late, dist, tail = plan.fly(tour, P, op, cl, sv, U, V, v)
    assert late <= 0 and sorted(tour) == list(range(len(P)))
    d, al, cr = plan.leg_wind(P, tour[-1], 0, U, V, dep[-1])
    home = dep[-1] + plan.leg_time(d, al, cr, v)
    d, al, cr = plan.leg_wind(P, 0, tour[1], U, V, op[0])
    leave = st[1] - plan.leg_time(d, al, cr, v)           # no idling at the first stop
    arr[1] = st[1]
    k = tour[1:]
    h = np.clip((st[1:] - plan.T0) / 10800, 0, 12).round().astype(int)
    cloud = p["sky"]["cloud"][h, np.round(90 - p["lat"][k]).astype(int),
                              np.round(p["lon"][k]).astype(int) % 360]
    town = t[p["lead"][k - 1]]
    stops = [[str(c["name"]), str(c["cc"]), round(float(c["lat"]), 3), round(float(c["lon"]), 3),
              float(c["utc"]), round(float(p["kids"][i - 1])), round(float(x), 1), round(float(y), 1),
              round(float(z), 1), int(q)]
             for c, i, x, y, z, q in zip(town, k, arr[1:], st[1:], dep[1:], cloud)]
    meta = dict(year=year, towns=len(t), children=round(float(p["kids"].sum())), speed_kmh=round(v * 3600),
                sweep_kmh=round(v_sweep * 3600), nearest_kmh=round(v_near * 3600),
                distance_km=round(dist), tailwind_kmh=round(tail / dist * 3600, 1),
                leave=round(leave, 1), home=round(home, 1), gfs=p["runs"],
                fields="name cc lat lon utc children arrive start depart cloud".split())
    OUT.mkdir(exist_ok=True)
    body = ",\n".join(json.dumps(s, ensure_ascii=False, separators=(",", ":")) for s in stops)
    (OUT / "route.json").write_text(f'{{"meta":{json.dumps(meta)},\n"stops":[\n{body}\n]}}\n')
    export_towns(p, tour)
    print(json.dumps(meta, indent=1))


if __name__ == "__main__":
    main()
