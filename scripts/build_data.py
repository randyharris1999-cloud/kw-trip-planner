"""Build the app's data files for Kitchener-Waterloo.
  data/graph.json        walking network (Region streets + trails, City walkways and pathways)
  data/addresses.json    every civic address, snapped to the network
  data/streetnames.json  street names for map labels, plus freeways and ramps
  data/transit.json      GRT schedule (from data/gtfs/*.json, made by build_gtfs.py), stops snapped to the network
and, only if they don't exist yet, empty places / trees / buildings / water files for the basemap to fill in later.
Usage: python3 scripts/build_data.py [sources] [data]     (run fetch_region.py and build_gtfs.py first)
Formats are the same as 15-Minute Guelph's build scripts, so the Guelph app's code reads them unchanged."""
import json, math, collections, os, sys, datetime, re

SRC = sys.argv[1] if len(sys.argv) > 1 else "sources"
OUT = sys.argv[2] if len(sys.argv) > 2 else "data"
GT = os.path.join(OUT, "gtfs")

LAT0, LON0 = 43.45, -80.49
KX = 111320 * math.cos(math.radians(LAT0)); KY = 110574
def proj(lon, lat): return ((lon - LON0) * KX, (lat - LAT0) * KY)
def unproj(x, y): return (x / KX + LON0, y / KY + LAT0)
E5 = lambda v: round(v * 1e5)
WALK = 80.0   # metres per minute
def load(name):
    p = os.path.join(SRC, name + ".geojson")
    return json.load(open(p))["features"] if os.path.exists(p) else []
def lines_of(geom):
    if not geom: return []
    if geom["type"] == "LineString": return [geom["coordinates"]]
    if geom["type"] == "MultiLineString": return geom["coordinates"]
    return []
def dump(name, obj):
    p = os.path.join(OUT, name + ".json"); json.dump(obj, open(p, "w"), separators=(",", ":"))
    print(f"{name}.json {os.path.getsize(p) // 1024} KB")

# ---------------- street classes and names ----------------
streets = load("streets")
if not streets: sys.exit(f"no streets in {SRC}/ - run scripts/fetch_region.py first")
P0 = streets[0]["properties"]
NAME_F = next((k for k in ("FullStreetName", "FullName", "StreetName", "FULL_NAME", "STREETNAME", "Name") if k in P0),
              next((k for k in P0 if "name" in k.lower() and "muni" not in k.lower()), None))
print("street name field:", NAME_F, "| CartoClass values:", dict(collections.Counter(f["properties"].get("CartoClass") for f in streets).most_common()))
def carto(p): return (p.get("CartoClass") or "").strip()
def cls_of(p):
    c = carto(p).lower()
    if "arterial" in c or "highway" in c or "provincial" in c or "regional" in c: return 3
    if "collector" in c: return 2
    return 1
NO_WALK_ACCESS = {"Closed", "Future or planned road", "Emergency Access Only", "Private gated road"}
def walkable(p): return carto(p) not in ("Freeway", "Ramp", "Rapid Transit") and (p.get("PublicAccess") or "") not in NO_WALK_ACCESS

# ---------------- 1. collect walking lines ----------------
lines = []   # (kind, pts, nonode)
for f in streets:
    p = f["properties"]
    if not walkable(p): continue
    kind = {3: "Arterial", 2: "Collector", 1: "Local"}[cls_of(p)]
    for l in lines_of(f["geometry"]): lines.append((kind, [proj(*c[:2]) for c in l], False))
for f in load("trails"):
    for l in lines_of(f["geometry"]): lines.append(("Trail", [proj(*c[:2]) for c in l], False))
for f in load("paths_kitchener"):
    p = f["properties"]; sub_ = (p.get("SUBCATEGORY") or "").upper()
    kind = "Link" if sub_.startswith("LINK") or sub_ == "CROSSWALK" else "Trail"
    nonode = (p.get("FEATURE_TYPE") or "").upper() in ("UNDERPASS", "OVERPASS", "BRIDGE")
    for l in lines_of(f["geometry"]): lines.append((kind, [proj(*c[:2]) for c in l], nonode))
for f in load("paths_waterloo"):
    for l in lines_of(f["geometry"]): lines.append(("Trail", [proj(*c[:2]) for c in l], False))
lines = [l for l in lines if len(l[1]) >= 2]
print("lines", len(lines), dict(collections.Counter(k for k, _, _ in lines)))

# ---------------- 2. vertex graph (1 m snapping) ----------------
key_of = {}; vx = []; vy = []
def vid(x, y):
    k = (round(x), round(y)); i = key_of.get(k)
    if i is None: i = len(vx); key_of[k] = i; vx.append(x); vy.append(y)
    return i
adj = collections.defaultdict(dict)
line_of_v = collections.defaultdict(set); endpoints = []; nonode_seg = set()
def densify(pts, step=50):
    out = [pts[0]]
    for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
        d = math.hypot(x2 - x1, y2 - y1); n = int(d // step)
        for i in range(1, n + 1):
            t = i / (n + 1); out.append((x1 + (x2 - x1) * t, y1 + (y2 - y1) * t))
        out.append((x2, y2))
    return out
for li, (kind, pts, nonode) in enumerate(lines):
    ids = [vid(x, y) for x, y in densify(pts)]
    ids = [v for i, v in enumerate(ids) if i == 0 or v != ids[i - 1]]
    if len(ids) < 2: continue
    for a, b in zip(ids, ids[1:]):
        d = math.hypot(vx[a] - vx[b], vy[a] - vy[b])
        if b in adj[a] and adj[a][b][0] <= d: continue
        adj[a][b] = (d, kind); adj[b][a] = (d, kind)
        if nonode: nonode_seg.add((min(a, b), max(a, b)))
    for v in ids: line_of_v[v].add(li)
    endpoints += [ids[0], ids[-1]]
print("vertices", len(vx))

# ---------------- 3. join dangling ends to nearby other lines (<= 25 m) ----------------
CELL = 30
grid = collections.defaultdict(list)
for i in range(len(vx)): grid[(int(vx[i] // CELL), int(vy[i] // CELL))].append(i)
def near(x, y, r):
    cx, cy = int(x // CELL), int(y // CELL); n = int(r // CELL) + 1
    for gx in range(cx - n, cx + n + 1):
        for gy in range(cy - n, cy + n + 1):
            for j in grid.get((gx, gy), ()):
                d = math.hypot(vx[j] - x, vy[j] - y)
                if d <= r: yield j, d
added = 0
for v in set(endpoints):
    if len(adj[v]) != 1: continue
    best = None
    for j, d in near(vx[v], vy[v], 25):
        if j == v or j in adj[v] or (line_of_v[j] & line_of_v[v]): continue
        if best is None or d < best[1]: best = (j, d)
    if best:
        j, d = best; adj[v][j] = (max(d, 1), "Link"); adj[j][v] = (max(d, 1), "Link"); added += 1
print("dangle links", added)

# ---------------- 3b. node at-grade crossings that share no vertex (never bridges / underpasses) ----------------
segs = [(a, b) for a in adj for b in adj[a] if a < b and (a, b) not in nonode_seg]
sgrid = collections.defaultdict(list)
for i, (a, b) in enumerate(segs):
    for gx in range(int(min(vx[a], vx[b]) // 50), int(max(vx[a], vx[b]) // 50) + 1):
        for gy in range(int(min(vy[a], vy[b]) // 50), int(max(vy[a], vy[b]) // 50) + 1):
            sgrid[(gx, gy)].append(i)
def orient(a, b, c): return (vx[b] - vx[a]) * (vy[c] - vy[a]) - (vy[b] - vy[a]) * (vx[c] - vx[a])
splits = collections.defaultdict(list); seen_pairs = set()
for ids in sgrid.values():
    for x in range(len(ids)):
        for y in range(x + 1, len(ids)):
            i, j = ids[x], ids[y]
            if (i, j) in seen_pairs: continue
            seen_pairs.add((i, j))
            (a, b), (c, d) = segs[i], segs[j]
            if len({a, b, c, d}) < 4: continue
            d1, d2, d3, d4 = orient(c, d, a), orient(c, d, b), orient(a, b, c), orient(a, b, d)
            if d1 * d2 < 0 and d3 * d4 < 0:
                t = d1 / (d1 - d2); px, py = vx[a] + t * (vx[b] - vx[a]), vy[a] + t * (vy[b] - vy[a])
                nv = len(vx); vx.append(px); vy.append(py)
                splits[i].append((t, nv)); splits[j].append((d3 / (d3 - d4), nv))
for i, lst in splits.items():
    a, b = segs[i]; d, kind = adj[a][b]
    del adj[a][b]; del adj[b][a]
    chain = [a] + [v for _, v in sorted(lst)] + [b]
    for p, q in zip(chain, chain[1:]):
        L = max(math.hypot(vx[p] - vx[q], vy[p] - vy[q]), 0.1); adj[p][q] = (L, kind); adj[q][p] = (L, kind)
print("crossings noded", sum(len(l) for l in splits.values()) // 2)

# ---------------- 4. keep the largest connected piece ----------------
comp = {}; sizes = []
for s in list(adj):
    if s in comp: continue
    st = [s]; comp[s] = len(sizes); n = 0
    while st:
        u = st.pop(); n += 1
        for w in adj[u]:
            if w not in comp: comp[w] = len(sizes); st.append(w)
    sizes.append(n)
big = max(range(len(sizes)), key=lambda i: sizes[i])
keep = {v for v, c in comp.items() if c == big}
print("pieces", len(sizes), "largest", sizes[big], "of", sum(sizes))

# ---------------- 5. collapse chains into edges, split every <= 70 m ----------------
MAXSEG = 70
is_key = {v for v in keep if len(adj[v]) != 2}
edges = []; done_pairs = set()
def walk_chain(a, b):
    path = [a, b]; length = adj[a][b][0]; kinds = collections.Counter({adj[a][b][1]: adj[a][b][0]}); prev, cur = a, b
    while cur not in is_key and length < MAXSEG:
        nxt = [w for w in adj[cur] if w != prev][0]; d, k = adj[cur][nxt]
        length += d; kinds[k] += d; path.append(nxt); prev, cur = cur, nxt
    is_key.add(cur)
    return path, length, kinds.most_common(1)[0][0]
def consume(pending):
    while pending:
        a = pending.pop()
        for b in list(adj[a]):
            if b not in keep or (a, b) in done_pairs: continue
            path, length, kind = walk_chain(a, b)
            for p, q in zip(path, path[1:]): done_pairs.add((p, q)); done_pairs.add((q, p))
            edges.append((path[0], path[-1], length, kind, path)); pending.append(path[-1])
consume(list(is_key))
for v in keep:   # loops with no junction on them
    if any((v, w) not in done_pairs for w in adj[v]): is_key.add(v); consume([v])
keys = sorted({e[0] for e in edges} | {e[1] for e in edges}); kidx = {v: i for i, v in enumerate(keys)}
N = len(keys); NX = [vx[v] for v in keys]; NY = [vy[v] for v in keys]
print("nodes", N, "edges", len(edges))
def ll(x, y): lon, lat = unproj(x, y); return [E5(lon), E5(lat)]
KCODE = {"Trail": 0, "Local": 1, "Link": 1, "Collector": 2, "Arterial": 3}
gnodes = []
for i in range(N): gnodes += ll(NX[i], NY[i])
gedges = []; ggeom = []
for a, b, L, k, p in edges:
    gedges += [kidx[a], kidx[b], round(L), KCODE.get(k, 1)]
    pts = [p[0]]
    for v in p[1:-1]:
        if math.hypot(vx[v] - vx[pts[-1]], vy[v] - vy[pts[-1]]) >= 6: pts.append(v)
    pts.append(p[-1]); flat = []
    for v in pts[1:-1]: flat += ll(vx[v], vy[v])
    ggeom.append(flat)
os.makedirs(OUT, exist_ok=True)
dump("graph", {"nodes": gnodes, "edges": gedges, "geom": ggeom})

NCELL = 40
ngrid = collections.defaultdict(list)
for i in range(N): ngrid[(int(NX[i] // NCELL), int(NY[i] // NCELL))].append(i)
def nearest_node(x, y):
    best = (None, 1e18); r = 1
    while True:
        cx, cy = int(x // NCELL), int(y // NCELL)
        for gx in range(cx - r, cx + r + 1):
            for gy in range(cy - r, cy + r + 1):
                for j in ngrid.get((gx, gy), ()):
                    d = math.hypot(NX[j] - x, NY[j] - y)
                    if d < best[1]: best = (j, d)
        if best[0] is not None and best[1] <= r * NCELL: return best
        r *= 2
        if r > 128: return best

# ---------------- street names (labels) and freeways ----------------
def thin(ring, tol_m):
    out = [ring[0]]
    for p in ring[1:]:
        q = out[-1]
        if math.hypot((p[0] - q[0]) * KX, (p[1] - q[1]) * KY) >= tol_m: out.append(p)
    if out[-1] is not ring[-1] and len(ring) > 1: out.append(ring[-1])
    flat = []; px = py = 0
    for x, y in ((E5(p[0]), E5(p[1])) for p in out): flat += [x - px, y - py]; px, py = x, y
    return flat, len(out)
SHORT = {"STREET": "St", "ST": "St", "ROAD": "Rd", "RD": "Rd", "DRIVE": "Dr", "DR": "Dr", "AVENUE": "Ave", "AVE": "Ave", "CRESCENT": "Cres", "CRES": "Cres",
         "COURT": "Crt", "CRT": "Crt", "CT": "Crt", "PLACE": "Pl", "PL": "Pl", "BOULEVARD": "Blvd", "BLVD": "Blvd", "PARKWAY": "Pkwy", "PKWY": "Pkwy", "PKY": "Pkwy",
         "CIRCLE": "Cir", "CIR": "Cir", "TERRACE": "Terr", "TERR": "Terr", "HIGHWAY": "Hwy", "HWY": "Hwy", "SQUARE": "Sq", "SQ": "Sq",
         "NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W"}
DIRS = {"N", "S", "E", "W", "NE", "NW", "SE", "SW"}
def word(w):
    if w.upper() in DIRS: return w.upper()
    if any(c.isdigit() for c in w): return w.upper()
    t = w[:1].upper() + w[1:].lower()
    if t.startswith("Mc") and len(t) > 2: t = "Mc" + t[2].upper() + t[3:]
    return "-".join(p[:1].upper() + p[1:] for p in t.split("-"))
def short(nm):
    ws = (nm or "").replace(".", "").split()
    if not ws: return ""
    out = []
    for i, w in enumerate(ws):
        u = w.upper()
        if i > 0 and u in SHORT and (i == len(ws) - 1 or (i == len(ws) - 2 and ws[-1].upper() in DIRS | {"NORTH", "SOUTH", "EAST", "WEST"})): out.append(SHORT[u])
        elif u == "ST" and i == 0: out.append("St.")
        else: out.append(word(w))
    return " ".join(out)
names = []; nidx = {}; sl = []; hwy = []
for f in streets:
    p = f["properties"]; c = carto(p)
    if c == "Rapid Transit": continue
    for l in lines_of(f["geometry"]):
        flat, n = thin([q[:2] for q in l], 3)
        if n < 2: continue
        if c in ("Freeway", "Ramp"): hwy.append([1 if c == "Ramp" else 0, flat]); continue
        nm = short(p.get(NAME_F)) if NAME_F else ""
        if not nm: continue
        if nm not in nidx: nidx[nm] = len(names); names.append(nm)
        sl.append([nidx[nm], cls_of(p), flat])
dump("streetnames", {"names": names, "segs": sl, "hwy": hwy})
print("street names", len(names), names[:6], "freeway/ramp pieces", len(hwy))

# ---------------- addresses ("200 King Street West", like Guelph's) ----------------
LONG = {"ST": "Street", "RD": "Road", "DR": "Drive", "AVE": "Avenue", "AV": "Avenue", "CRES": "Crescent", "CRT": "Court", "CT": "Court", "PL": "Place",
        "BLVD": "Boulevard", "PKY": "Parkway", "PKWY": "Parkway", "CIR": "Circle", "TERR": "Terrace", "HWY": "Highway", "SQ": "Square", "LN": "Lane",
        "TRL": "Trail", "GT": "Gate", "HTS": "Heights", "PT": "Point", "GDNS": "Gardens", "GRV": "Grove", "LANDNG": "Landing", "PTWY": "Pathway"}
LONGDIR = {"N": "North", "S": "South", "E": "East", "W": "West"}
def addr_text(a):
    ws = (a or "").replace(".", "").split()
    out = []
    for i, w in enumerate(ws):
        u = w.upper(); last = i == len(ws) - 1
        if i == 0: out.append(u)                                         # civic number, e.g. 200A
        elif last and u in LONGDIR and i >= 3: out.append(LONGDIR[u])
        elif u in LONG and i >= 2 and (last or (i == len(ws) - 2 and ws[-1].upper() in LONGDIR)): out.append(LONG[u])
        elif u == "ST" and i == 1: out.append("St.")
        else: out.append(word(w))
    return " ".join(out)
raw = []
for f in load("addresses"):
    g = f.get("geometry"); p = f["properties"]
    if not g or not p.get("FullAddress"): continue
    lon, lat = g["coordinates"][:2]; raw.append((addr_text(p["FullAddress"]), p.get("Municipality") or "", lon, lat))
dup = collections.Counter(t for t, _, _, _ in raw)
A = {"text": [], "lon": [], "lat": [], "node": [], "conn": []}
for t, m, lon, lat in sorted(raw):
    n, c = nearest_node(*proj(lon, lat))
    A["text"].append(f"{t}, {m}" if dup[t] > 1 and m else t); A["lon"].append(E5(lon)); A["lat"].append(E5(lat)); A["node"].append(n); A["conn"].append(round(c))
dump("addresses", A)
print("addresses", len(A["text"]), A["text"][:3], "names shared by both cities:", sum(1 for v in dup.values() if v > 1))

# ---------------- transit (GRT) ----------------
R = json.load(open(os.path.join(GT, "routes.json")))
STOPS = json.load(open(os.path.join(GT, "stops.json")))["stops"]
SCH = json.load(open(os.path.join(GT, "schedule.json")))
svc, pats, heads, trips = SCH["services"], SCH["patterns"], SCH["headsigns"], SCH["trips"]
def active(date):
    d = datetime.date(int(date[:4]), int(date[4:6]), int(date[6:])); wd = d.weekday()
    return {sid for sid, s in svc.items() if (date in s["add"]) or (s["days"][wd] and s["start"] <= date <= s["end"] and date not in s["rem"])}
trips_by_svc = collections.Counter(t[1] for t in trips)
def ntrips(date): return sum(trips_by_svc[s] for s in active(date))
# one ordinary day of each type from the next three weeks: the first that runs at least 90% of that type's busiest day (skips holidays)
today = datetime.date.today()
cands = collections.defaultdict(list)
for k in range(21):
    d = today + datetime.timedelta(days=k); wd = d.weekday()
    typ = "saturday" if wd == 5 else "sunday" if wd == 6 else "weekday" if wd in (1, 2, 3) else None
    if typ: ds = d.strftime("%Y%m%d"); cands[typ].append((ds, ntrips(ds)))
DAYS = {}
for typ in ("weekday", "saturday", "sunday"):
    mx = max(n for _, n in cands[typ]); DAYS[typ] = next(ds for ds, n in cands[typ] if n >= 0.9 * mx)
print("service days", DAYS, {t: ntrips(d) for t, d in DAYS.items()})

# routes: numbered first, colours from a fixed palette (GRT's schedule gives every route the same blue)
PALETTE = ["#1E63FF", "#E5373A", "#0FA36B", "#F28C28", "#8E44D9", "#00A3C4", "#D6336C", "#5C7C0E", "#B35C00", "#2F4FA8",
           "#C2185B", "#00897B", "#7B5E00", "#6A3FB5", "#E0602B", "#0277BD", "#9E2A2B", "#2E7D32", "#AD1457", "#455A64",
           "#D84315", "#1565C0", "#6D4C41", "#00838F", "#8D6E00", "#5E35B1", "#C62828", "#558B2F", "#4527A0", "#EF6C00"]
def rkey(rid):
    n = R[rid]["n"]; num = int("".join(c for c in n if c.isdigit()) or 999); return (num, n)
rids = sorted(R, key=rkey)
def colour(rid, i):
    n = R[rid]["n"]
    if n.startswith("301") or "ION" in R[rid]["name"].upper(): return "#0A4DA2" if n.startswith("301") else "#3D7FD9"   # ION light rail and ION bus
    if R[rid]["c"].upper() != "#0F6EB4": return R[rid]["c"]          # a real colour from GRT, if it ever sends one
    return PALETTE[i % len(PALETTE)]
ridx = {rid: i for i, rid in enumerate(rids)}
def label(rid):
    # GRT numbers the ION shuttle 3011 and calls it "301R ION Shuttle": show 301R, as the stops do
    n, nm = R[rid]["n"], R[rid]["name"]; m = re.match(r"^(\d+[A-Z])\s+(.+)$", nm)
    return [m.group(1), m.group(2)] if m and n.startswith(re.sub(r"\D", "", m.group(1))) else [n, nm]
routes_out = [label(rid) + [colour(rid, i), rid, "#FFFFFF"] for i, rid in enumerate(rids)]

# stops: only those in Kitchener-Waterloo (within 300 m of the walking network); index stays the GTFS order
inside = []; stop_out = []; stop_xy = []; old_to_new = {}
for i, s in enumerate(STOPS):
    code, name, lat, lon, sid = s; x, y = proj(lon, lat); n, d = nearest_node(x, y)
    name = re.sub(r"\bOf\b", "of", name).replace("Univeristy", "University")
    if d > 300: continue
    old_to_new[i] = len(stop_out); stop_xy.append((x, y))
    stop_out.append([code, name, E5(lon), E5(lat), int(n), round(d), sid])
print("stops", len(stop_out), "of", len(STOPS), "(the rest are outside Kitchener-Waterloo)")
# trip shapes: every route shape, flattened (thinned to ~8 m)
tshapes = []; tsidx = {}
for rid in rids:
    for k, sh in enumerate(R[rid]["shapes"]):
        keep = [sh[0]]
        for p in sh[1:-1]:
            if math.hypot((p[1] - keep[-1][1]) * KX, (p[0] - keep[-1][0]) * KY) >= 8: keep.append(p)
        if len(sh) > 1: keep.append(sh[-1])
        flat = []
        for lat, lon in keep: flat += [E5(lon), E5(lat)]
        tsidx[(rid, k)] = len(tshapes); tshapes.append(flat)
transit = {"days": {}, "routes": routes_out, "stops": stop_out, "dates": DAYS}
shape_use = collections.Counter()
for day, date in DAYS.items():
    act = active(date); tinfo = []; tids = []; tsh = []; hd = []; conns = []
    for pi, sv, hi, tid, times in trips:
        if sv not in act: continue
        pat = pats[pi]; seq = pat["s"]; t = 0; ts = []
        for dt in times: t += dt; ts.append(t)
        legs = [(ts[k], ts[k + 1], old_to_new[seq[k]], old_to_new[seq[k + 1]]) for k in range(len(seq) - 1) if seq[k] in old_to_new and seq[k + 1] in old_to_new]
        if not legs: continue
        ti = len(tinfo); tinfo.append(ridx[pat["r"]]); tids.append(tid); hd.append(hi)
        g = tsidx.get((pat["r"], pat["sh"])) if pat["sh"] >= 0 else None; tsh.append(g)
        if day == "weekday" and g is not None: shape_use[(pat["r"], pat["sh"])] += 1
        for dp, ar, a, b in legs: conns.append((dp, ar, a, b, ti))
    conns.sort()
    used = sorted({h for h in hd}); hmap = {h: i for i, h in enumerate(used)}
    flat = []
    for c in conns: flat += c
    transit["days"][day] = {"trips": tinfo, "ids": tids, "shape": tsh, "head": [hmap[h] for h in hd], "headsigns": [heads[h] for h in used], "conns": flat}
    print(day, date, "trips", len(tinfo), "connections", len(conns))
# footpaths between stops (<= 250 m straight line, x1.25 for the street grid)
foot = []
for i, (x, y) in enumerate(stop_xy):
    for j, (x2, y2) in enumerate(stop_xy):
        if i != j and abs(x2 - x) <= 250 and abs(y2 - y) <= 250:
            d = math.hypot(x2 - x, y2 - y)
            if d <= 250: foot += [i, j, round(d * 1.25 / WALK * 60)]
transit["foot"] = foot
# the faded route network: each route's shapes that carry at least a fifth of its weekday trips
by_route = collections.defaultdict(list)
for (rid, k), n in shape_use.items(): by_route[rid].append((n, k))
shapes = []
for rid in rids:
    lst = sorted(by_route.get(rid, []), reverse=True)
    if not lst: lst = [(1, k) for k in range(len(R[rid]["shapes"]))]
    tot = sum(n for n, _ in lst)
    for n, k in lst:
        if n >= 0.2 * tot or n == lst[0][0]: shapes.append([ridx[rid], tshapes[tsidx[(rid, k)]]])
transit["shapes"] = shapes; transit["tshapes"] = tshapes
dump("transit", transit)

# ---------------- OpenStreetMap: buildings, water, parks, trees and places (business search) ----------------
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import osm_layers
done = osm_layers.build(SRC, OUT, globals())
# without OpenStreetMap sources: empty files, never overwriting ones already there
EMPTY = {"places": {"parks": [], "school": [], "facility": [], "restroom": [], "garden": [], "aed": [], "grocery": [], "pharmacy": [], "health": [], "food": [], "playground": [], "biz": []},
         "trees": {"species": [], "lon": [], "lat": [], "sp": [], "dbh": []}, "buildings": [], "water": []}
for name, obj in EMPTY.items():
    if not done and not os.path.exists(os.path.join(OUT, name + ".json")): dump(name, obj)
