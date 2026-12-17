"""Join GRT's two GTFS feeds into one folder: buses (staticfeeds/1) and ION light rail (staticfeeds/2).
Usage: python3 scripts/merge_gtfs.py <out-dir> <bus-dir> <ion-dir>
Route, trip and stop ids are kept as they are, because the live feeds refer to them. Service and shape ids
from the second feed get an "ion-" prefix so they can't clash with the bus feed's. A row whose id is already
there (a stop both feeds share, say) is kept once, from the first feed."""
import csv, os, sys

out, srcs = sys.argv[1], sys.argv[2:]
os.makedirs(out, exist_ok=True)
KEY = {"agency.txt": "agency_id", "stops.txt": "stop_id", "routes.txt": "route_id", "trips.txt": "trip_id",
       "calendar.txt": "service_id", "feed_info.txt": None}
PREFIX = ("service_id", "shape_id")
files = sorted({f for d in srcs if os.path.isdir(d) for f in os.listdir(d) if f.endswith(".txt")})
for name in files:
    header, rows, seen = [], [], set()
    for k, d in enumerate(srcs):
        p = os.path.join(d, name)
        if not os.path.exists(p): continue
        with open(p, encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                r = {(a or "").strip(): (b or "").strip() for a, b in r.items() if a}
                if k > 0:
                    for c in PREFIX:
                        if r.get(c): r[c] = "ion-" + r[c]
                for c in r:
                    if c not in header: header.append(c)
                key = KEY.get(name, "")
                if key is None and k > 0: continue                      # feed_info: keep the first feed's
                if key:
                    if r.get(key) in seen: continue
                    seen.add(r.get(key))
                rows.append(r)
    with open(os.path.join(out, name), "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=header); w.writeheader()
        for r in rows: w.writerow({c: r.get(c, "") for c in header})
    print(f"{name}: {len(rows)} rows")
