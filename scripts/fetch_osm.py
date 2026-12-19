"""Turn the OpenStreetMap layers cut out of Geofabrik's Ontario file (by the GitHub Action, with osmium) into the
element lists osm_layers.py reads: sources/osm_buildings.json and sources/osm_other.json.
Usage: python3 scripts/fetch_osm.py sources     (needs sources/osm_buildings.geojsonseq and sources/osm_other.geojsonseq)
© OpenStreetMap contributors, ODbL."""
import json, os, sys

src = sys.argv[1] if len(sys.argv) > 1 else "sources"
def elements(path):
    out = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip().lstrip("\x1e")
            if not line: continue
            ft = json.loads(line); g = ft.get("geometry") or {}; tags = {k: str(v) for k, v in (ft.get("properties") or {}).items() if not k.startswith("@")}
            t, c = g.get("type"), g.get("coordinates")
            if t == "Point": out.append({"type": "node", "lon": c[0], "lat": c[1], "tags": tags})
            elif t == "LineString": out.append({"type": "way", "geometry": [{"lon": p[0], "lat": p[1]} for p in c], "tags": tags})
            elif t in ("Polygon", "MultiPolygon"):
                polys = [c] if t == "Polygon" else c
                out.append({"type": "poly", "polys": [[[p[:2] for p in r] for r in poly] for poly in polys], "tags": tags})
    return out
for name in ("osm_buildings", "osm_other"):
    p = os.path.join(src, name + ".geojsonseq")
    if not os.path.exists(p) or os.path.getsize(p) == 0: print(f"{name}: no OpenStreetMap extract this week (the app keeps last week's)"); continue
    els = elements(p)
    json.dump({"elements": els}, open(os.path.join(src, name + ".json"), "w"), separators=(",", ":"))
    print(f"{name}: {len(els)} features")
