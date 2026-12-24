"""Route planner: a wind-aware travelling salesman problem with bedtime windows.

Every town belongs to a stop (one roof-hopping area sharing a clock). Santa may only
work a stop between 21:00 and 05:00 local time. We look for the order of stops
that lets the sleigh do that at the lowest possible airspeed.
"""
import numpy as np
from numba import njit, prange

R = 6371.0
BED, DAWN = 21, 5            # local hours
AREA_KM = 130                # reach of one stop
DROP_HOURS = 9.0             # time spent on rooftops, shared out by sqrt(children)
T0 = 6 * 3600                # all times are seconds after 00:00 UTC, Dec 24


def xyz(lat, lon):
    la, lo = np.radians(lat), np.radians(lon)
    return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], -1)


def make_stops(t):
    """Leader clustering: the town with most children claims everything within
    AREA_KM on the same clock. Returns (town index per stop, stop index per town)."""
    X = xyz(t["lat"], t["lon"])
    owner = np.full(len(t), -1)
    best = np.full(len(t), -2.0)
    lead = []
    for i in np.argsort(-t["kids"], kind="stable"):
        if owner[i] >= 0:
            continue
        c = X @ X[i]
        m = (c > np.cos(AREA_KM / R)) & (t["utc"] == t["utc"][i]) & (c > best)
        owner[m], best[m] = len(lead), c[m]
        lead.append(i)
    return np.array(lead), owner


# ---------- physics ----------
@njit(cache=True)
def leg_wind(P, a, b, U, V, tsec):
    """Distance, and mean along-track / cross-track wind (km/s), for the great circle a-b."""
    c = min(1.0, max(-1.0, P[a, 0]*P[b, 0] + P[a, 1]*P[b, 1] + P[a, 2]*P[b, 2]))
    w = np.arccos(c)
    if w < 1e-6:
        return 0.0, 0.0, 0.0
    s = np.sin(w)
    f = (tsec - T0) / 10800.0
    f = min(max(f, 0.0), U.shape[0] - 1.001)
    k = int(f); f -= k
    al = cr = 0.0
    n = 3 if w < 0.5 else 9
    for q in range(n):
        g = (q + 0.5) / n
        p, r = np.sin((1 - g) * w) / s, np.sin(g * w) / s
        x = p*P[a, 0] + r*P[b, 0]; y = p*P[a, 1] + r*P[b, 1]; z = p*P[a, 2] + r*P[b, 2]
        # heading = derivative of the great circle
        p, r = -np.cos((1 - g) * w) / s, np.cos(g * w) / s
        dx = p*P[a, 0] + r*P[b, 0]; dy = p*P[a, 1] + r*P[b, 1]; dz = p*P[a, 2] + r*P[b, 2]
        h = max(np.sqrt(x*x + y*y), 1e-9)
        e = (-y*dx + x*dy) / h
        nn = dz * h - z * (x*dx + y*dy) / h
        i = int(round(90 - np.degrees(np.arcsin(max(-1.0, min(1.0, z))))))
        j = int(round(np.degrees(np.arctan2(y, x)))) % 360
        u = (1 - f) * U[k, i, j] + f * U[k + 1, i, j]
        v = (1 - f) * V[k, i, j] + f * V[k + 1, i, j]
        al += u*e + v*nn
        cr += u*nn - v*e
    return R * w, al / n / 1000, cr / n / 1000


@njit(cache=True)
def leg_time(d, al, cr, v):
    return d / (np.sqrt(v*v - cr*cr) + al)


@njit(parallel=True, cache=True)
def legs(P, U, V, mid):
    n = len(P)
    D = np.empty((n, n), np.float32); A = np.empty((n, n), np.float32); C = np.empty((n, n), np.float32)
    for a in prange(n):
        for b in range(n):
            D[a, b], A[a, b], C[a, b] = leg_wind(P, a, b, U, V, mid[a])
    return D, A, C


@njit(cache=True)
def time_matrix(D, A, C, v):
    n = len(D)
    T = np.empty((n, n), np.float32)
    for a in range(n):
        for b in range(n):
            T[a, b] = leg_time(D[a, b], A[a, b], C[a, b], v)
    return T


# ---------- optimiser ----------
@njit(cache=True)
def refresh(tour, T, op, cl, sv, S, pos, lo, hi):
    """Rebuild the schedule after tour[lo:hi] changed. S holds, in tour order (so the
    scans below never jump around memory): leg time, open, close, service, departure,
    running lateness, slack, and running tour time forwards and backwards."""
    E, o, c, w, dep, late, slack, F, B = S
    n = len(tour)
    for k in range(lo, min(hi + 1, n)):
        b = tour[k]; pos[b] = k
        o[k] = op[b]; c[k] = cl[b]; w[k] = sv[b]
        E[k] = T[tour[k-1], b] if k else 0.0
    f0, b0 = F[min(hi, n-1)], B[min(hi, n-1)]
    for k in range(max(lo, 1), min(hi + 1, n)):
        F[k] = F[k-1] + E[k]; B[k] = B[k-1] + T[tour[k], tour[k-1]]
    df, db = F[min(hi, n-1)] - f0, B[min(hi, n-1)] - b0
    for k in range(hi + 1, n):
        F[k] += df; B[k] += db
    if lo == 0:
        dep[0] = o[0]; late[0] = 0.0; lo = 1
    for k in range(lo, n):
        s = max(dep[k-1] + E[k], o[k])
        late[k] = late[k-1] + max(0.0, s - c[k])
        dep[k] = s + w[k]
    # slack[k]: how much later we may leave stop k without anybody waking up
    slack[n-1] = 1e9
    for k in range(n - 2, -1, -1):
        arr = dep[k] + E[k+1]; s = max(arr, o[k+1])
        slack[k] = (s - arr) + max(0.0, min(slack[k+1], c[k+1] - s))


@njit(cache=True)
def added_late(tour, T, op, cl, sv, S, i, order, m, limit):
    """Change in lateness if tour[i:i+m] became order[:m]; stops early past `limit`."""
    E, o, c, w, dep, late, slack, F, B = S
    t = dep[i-1]; prev = tour[i-1]
    L = 0.0; base = late[i-1]; n = len(tour)
    most = limit + late[n-1] - base
    for q in range(m):
        b = order[q]
        s = max(t + T[prev, b], op[b])
        if s > cl[b]:
            L += s - cl[b]
            if L > most: return 1e18
        t = s + sv[b]; prev = b
    k = i + m
    if k < n:                                   # the one new leg after the change
        s = max(t + T[prev, tour[k]], o[k]); L += max(0.0, s - c[k]); t = s + w[k]; k += 1
    while True:
        if L > most: return 1e18
        d = t - dep[k-1]                        # shift against the current schedule
        old = late[k-1] - base
        if k >= n or abs(d) < 1e-3 or (d < 0 and late[n-1] == late[k-1]) or (0 <= d <= slack[k-1]):
            return L - old
        s = max(t + E[k], o[k]); L += max(0.0, s - c[k]); t = s + w[k]; k += 1


@njit(cache=True)
def anneal(tour, T, op, cl, sv, near, iters, hot, cold, lam, seed):
    """Or-opt and 2-opt with neighbour lists. Tour lengths are O(1) from prefix sums;
    bedtimes are only checked for moves the temperature would already accept."""
    np.random.seed(seed)
    n = len(tour); K = near.shape[1]
    S = np.zeros((9, n)); late, F, B = S[5], S[7], S[8]
    pos = np.empty(len(T), np.int64); buf = np.empty(n, tour.dtype)
    refresh(tour, T, op, cl, sv, S, pos, 0, n)
    cost = F[n-1] + lam * late[n-1]
    best = cost; keep = tour.copy()
    for it in range(iters):
        temp = hot * (cold / hot) ** (it / iters)
        gate = -temp * np.log(np.random.random() + 1e-300)
        a = tour[np.random.randint(1, n)]
        b = near[a, np.random.randint(K)]
        i, j = pos[a], pos[b]
        room = gate + lam * late[n-1]           # the most a move could win back
        if np.random.random() < 0.4:            # 2-opt: reverse a stretch so a meets b
            if i > j: i, j = j, i
            if np.random.random() < 0.5: i += 1
            else: j -= 1
            if i < 1 or j <= i: continue
            d = T[tour[i-1], tour[j]] - T[tour[i-1], tour[i]] + (B[j] - B[i]) - (F[j] - F[i])
            if j + 1 < n: d += T[tour[i], tour[j+1]] - T[tour[j], tour[j+1]]
            if d > room: continue
            lo, m = i, j - i + 1
            for q in range(m): buf[q] = tour[j-q]
        else:                                   # Or-opt: move a run of stops next to b
            ln = 1 + int(24 * np.random.random() ** 2)
            e = i + ln - 1
            if e >= n or (i <= j <= e): continue
            rev = np.random.random() < 0.5
            if np.random.random() < 0.5: j -= 1  # insert after position j
            if j < 0 or i - 1 <= j <= e: continue
            h, tl = (tour[e], tour[i]) if rev else (tour[i], tour[e])
            d = T[tour[j], h] - T[tour[i-1], tour[i]]
            if rev: d += (B[e] - B[i]) - (F[e] - F[i])
            if e + 1 < n: d += T[tour[i-1], tour[e+1]] - T[tour[e], tour[e+1]]
            if j + 1 < n: d += T[tl, tour[j+1]] - T[tour[j], tour[j+1]]
            if d > room: continue
            q = 0
            if j > e:
                lo = i
                for k in range(e + 1, j + 1): buf[q] = tour[k]; q += 1
            else:
                lo = j + 1
            for k in range(ln): buf[q] = tour[e-k] if rev else tour[i+k]; q += 1
            if j < i:
                for k in range(j + 1, i): buf[q] = tour[k]; q += 1
            m = q
        dl = added_late(tour, T, op, cl, sv, S, lo, buf, m, (gate - d) / lam)
        if d + lam * dl > gate: continue
        tour[lo:lo+m] = buf[:m]
        refresh(tour, T, op, cl, sv, S, pos, lo, lo + m)
        cost = F[n-1] + lam * late[n-1]
        if cost < best - 1e-6:
            best = cost; keep[:] = tour
    return keep, best


@njit(cache=True)
def fly(tour, P, op, cl, sv, U, V, v):
    """Fly a fixed order through the moving forecast. Returns arrivals, starts,
    departures, total lateness, distance, and tailwind-km."""
    n = len(tour)
    arr = np.empty(n); st = np.empty(n); dep = np.empty(n)
    dep[0] = arr[0] = st[0] = op[tour[0]]
    L = dist = tail = 0.0
    for k in range(1, n):
        d, al, cr = leg_wind(P, tour[k-1], tour[k], U, V, dep[k-1])
        arr[k] = dep[k-1] + leg_time(d, al, cr, v)
        st[k] = max(arr[k], op[tour[k]])
        L += max(0.0, st[k] - cl[tour[k]])
        dep[k] = st[k] + sv[tour[k]]
        dist += d; tail += al * d
    return arr, st, dep, L, dist, tail


def slowest(tour, P, op, cl, sv, U, V):
    """Lowest airspeed (km/s) at which this order still gets everyone before dawn."""
    lo, hi = 0.5, 400.0
    while hi - lo > 1e-4 * hi:
        m = (lo + hi) / 2
        if fly(tour, P, op, cl, sv, U, V, m)[3] <= 0: hi = m
        else: lo = m
    return hi


@njit(cache=True)
def nearest_open(T, op, cl, sv):
    """Baseline: always fly to the nearest place where children are asleep right now."""
    n = len(T); done = np.zeros(n, np.bool_); tour = np.zeros(n, np.int64)
    done[0] = True; t = op[0]; late = 0.0
    for k in range(1, n):
        p = tour[k-1]; b = -1; bt = 1e18
        for j in range(n):
            if not done[j]:
                s = max(t + T[p, j], op[j])
                # places already past dawn stay candidates, so that nobody is skipped
                if s < bt: bt = s; b = j
        tour[k] = b; done[b] = True
        late += max(0.0, bt - cl[b]); t = bt + sv[b]
    return tour, late


def zone_sweep(lat, utc):
    """Baseline: time zone by time zone, up one and down the next."""
    out = [0]
    for q, z in enumerate(sorted(set(utc[1:]), reverse=True)):
        m = np.flatnonzero(utc == z); m = m[m > 0]
        out += list(m[np.argsort(lat[m] * (1 if q % 2 else -1))])
    return np.array(out, np.int64)
