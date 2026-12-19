"""Download Kitchener-Waterloo's OpenStreetMap data for the basemap and the place search, through Overpass.
Usage: python3 scripts/fetch_osm.py sources     (writes sources/osm_buildings.json and sources/osm_other.json)
© OpenStreetMap contributors, ODbL."""
import json, os, sys, time, urllib.parse, urllib.request

out = sys.argv[1] if len(sys.argv) > 1 else "sources"
os.makedirs(out, exist_ok=True)
S, W, N, E = 43.36, -80.64, 43.545, -80.37   # Kitchener and Waterloo with a margin (clipped later)
SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
           "https://overpass.private.coffee/api/interpreter"]
# what to fetch, and into how many tiles (rows x columns) to split the area so each request stays small
QUERIES = {
    "osm_other": ((2, 2), '''(
  way["natural"="water"]; relation["natural"="water"]; way["waterway"="riverbank"]; relation["waterway"="riverbank"];
  way["waterway"~"^(river|stream|canal)$"];
  way["leisure"~"^(park|nature_reserve|dog_park)$"]; relation["leisure"~"^(park|nature_reserve)$"];
  nwr["amenity"][name]; nwr["shop"][name]; nwr["office"][name]; nwr["healthcare"][name]; nwr["craft"][name];
  nwr["tourism"~"^(hotel|motel|museum|gallery|attraction|guest_house|hostel)$"][name];
  nwr["leisure"~"^(fitness_centre|sports_centre|ice_rink|stadium|golf_course|swimming_pool|bowling_alley)$"][name];
  nwr["leisure"="playground"]; nwr["leisure"="garden"]["garden:type"="community"];
  nwr["amenity"="toilets"]; node["emergency"="defibrillator"];
  node["natural"="tree"];
);'''),
    "osm_buildings": ((4, 4), '(way["building"]; relation["building"]["type"="multipolygon"];);'),
}
def ask(q):
    data = urllib.parse.urlencode({"data": q}).encode()
    for k in range(6):
        url = SERVERS[k % len(SERVERS)]
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "kw-transit-planner-build (github.com/randyharris1999-cloud/kw-trip-planner)"})
            with urllib.request.urlopen(req, timeout=400) as r: j = json.load(r)
            if j.get("remark") and ("error" in j["remark"].lower() or "timed out" in j["remark"].lower()): raise RuntimeError(j["remark"][:200])
            return j["elements"]
        except Exception as e:
            print(f"    {url.split('/')[2]} failed ({str(e)[:120]}); retrying"); time.sleep(15 * (k + 1))
    return None
# each file is written only when every tile of it arrived, so a bad week keeps last week's layer
for name, ((rows, cols), body) in QUERIES.items():
    got = {}; ok = True
    for r in range(rows):
        for c in range(cols):
            s_, n_ = S + (N - S) * r / rows, S + (N - S) * (r + 1) / rows
            w_, e_ = W + (E - W) * c / cols, W + (E - W) * (c + 1) / cols
            els = ask(f"[out:json][timeout:300][maxsize:1000000000][bbox:{s_},{w_},{n_},{e_}];{body}out geom qt;")
            if els is None: ok = False; print(f"  {name}: tile {r},{c} failed"); break
            for el in els: got[(el["type"], el["id"])] = el
            time.sleep(3)
        if not ok: break
    if ok:
        json.dump({"elements": list(got.values())}, open(os.path.join(out, name + ".json"), "w"), separators=(",", ":"))
        print(f"{name}: {len(got)} elements")
    else:
        print(f"{name}: skipped this week (the app keeps last week's)")
