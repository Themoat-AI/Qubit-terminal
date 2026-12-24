"""Checks on the planner and on the published route. Run: python -m pytest test_santa.py"""
import json
from pathlib import Path

import numpy as np

import plan

WEB = Path(__file__).parent / "web"
DOC = json.loads((WEB / "route.json").read_text())
STOPS, META = DOC["stops"], DOC["meta"]


def random_problem(n=60, seed=0):
    r = np.random.default_rng(seed)
    T = r.uniform(5, 100, (n, n)).astype("f4")
    op = r.uniform(0, 1500, n); op[0] = 0
    sv = r.uniform(1, 9, n)
    cl = op + r.uniform(100, 1500, n); cl[0] = 1e9
    return T, op, cl, sv


def lateness(tour, T, op, cl, sv):
    t, late = op[tour[0]], 0.0
    for a, b in zip(tour, tour[1:]):
        s = max(t + T[a, b], op[b]); late += max(0.0, s - cl[b]); t = s + sv[b]
    return late


def test_incremental_lateness_matches_full_recount():
    """The fast delta may be pessimistic when it stops early, never optimistic."""
    r = np.random.default_rng(1)
    exact = 0
    for seed in range(40):
        T, op, cl, sv = random_problem(seed=seed)
        n = len(T); sv0 = sv.copy(); sv0[0] = 0
        tour = np.r_[0, 1 + r.permutation(n - 1)]
        S = np.zeros((9, n)); pos = np.empty(n, np.int64)
        plan.refresh(tour, T, op, cl, sv0, S, pos, 0, n)
        for _ in range(25):
            i, j = np.sort(r.choice(np.arange(1, n), 2, replace=False))
            order = tour[i:j + 1][::-1].copy()
            new = tour.copy(); new[i:j + 1] = order
            got = plan.added_late(tour, T, op, cl, sv0, S, i, order, len(order), 1e15)
            want = lateness(new, T, op, cl, sv0) - lateness(tour, T, op, cl, sv0)
            assert got >= want - 0.05
            exact += abs(got - want) < 0.05
            tour = new
            plan.refresh(tour, T, op, cl, sv0, S, pos, i, j + 1)
            fresh = np.zeros((9, n))
            plan.refresh(tour, T, op, cl, sv0, fresh, pos, 0, n)
            assert np.allclose(S, fresh, atol=1e-2)
    assert exact > 900


def test_annealing_keeps_every_stop_and_improves():
    T, op, cl, sv = random_problem(120)
    near = np.argsort(T + np.eye(120) * 1e9, axis=1)[:, :12]; near[near == 0] = 1
    tour = np.arange(120)
    out, best = plan.anneal(tour.copy(), T, op, cl, sv, near, 200_000, 20.0, 0.1, 100.0, 1)
    assert sorted(out) == list(range(120)) and out[0] == 0
    assert best < T[tour[:-1], tour[1:]].sum() + 100 * lateness(tour, T, op, cl, sv)


def test_tailwind_is_faster_than_headwind():
    P = plan.xyz(np.array([0.0, 0.0]), np.array([0.0, 40.0]))
    U = np.full((13, 181, 360), 50.0, "f4"); V = np.zeros_like(U)
    d, east, _ = plan.leg_wind(P, 0, 1, U, V, 30000.0)
    _, west, _ = plan.leg_wind(P, 1, 0, U, V, 30000.0)
    assert abs(d - 6371 * np.radians(40)) < 1e-6
    assert abs(east - 0.05) < 1e-9 and abs(west + 0.05) < 1e-9


def test_published_route_respects_bedtime():
    for name, cc, lat, lon, utc, kids, arrive, start, depart, cloud in STOPS:
        local = start / 3600 + utc
        assert plan.BED - 1e-3 <= local and depart / 3600 + utc <= 24 + plan.DAWN + 1e-3, name


def test_published_route_is_flyable():
    P = plan.xyz(np.array([s[2] for s in STOPS]), np.array([s[3] for s in STOPS]))
    d = 2 * plan.R * np.arcsin(np.linalg.norm(P[1:] - P[:-1], axis=1) / 2)
    dt = np.array([b[6] - a[8] for a, b in zip(STOPS, STOPS[1:])])
    assert (dt >= 0).all()       # 0.0 is one island village listed twice, 200 m apart
    top = META["speed_kmh"] / 3600 + 0.12           # airspeed plus the strongest jet stream
    assert (d <= top * (dt + 0.1) + 0.2).all()       # times are rounded to 0.1 s


def test_nobody_is_missed():
    towns = (WEB / "towns.csv").read_text().splitlines()[1:]
    assert len(towns) == META["towns"]
    assert {int(l.split(",")[4]) for l in towns} == set(range(len(STOPS)))
    assert abs(sum(s[5] for s in STOPS) - META["children"]) < len(STOPS)
