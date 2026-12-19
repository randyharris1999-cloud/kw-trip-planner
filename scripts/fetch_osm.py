"""Download Kitchener-Waterloo's OpenStreetMap data for the basemap and the place search, through Overpass.
Usage: python3 scripts/fetch_osm.py sources     (writes sources/osm_buildings.json and sources/osm_other.json)
© OpenStreetMap contributors, ODbL."""
import json, os, sys, time, urllib.parse, urllib.request

out = sys.argv[1] if len(sys.argv) > 1 else "sources"
os.makedirs(out, exist_ok=True)
BBOX = "43.36,-80.64,43.545,-80.37"   # south, west, north, east: Kitchener and Waterloo with a margin (clipped later)
SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
           "https://overpass.private.coffee/api/interpreter"]
QUERIES = {
    "osm_buildings": f'[out:json][timeout:900][maxsize:2000000000][bbox:{BBOX}];(way["building"];relation["building"]["type"="multipolygon"];);out geom qt;',
    "osm_other": f'''[out:json][timeout:900][maxsize:2000000000][bbox:{BBOX}];
(
  way["natural"="water"]; relation["natural"="water"]; way["waterway"="riverbank"]; relation["waterway"="riverbank"];
  way["waterway"~"^(river|stream|canal)$"];
  way["leisure"~"^(park|nature_reserve|dog_park)$"]; relation["leisure"~"^(park|nature_reserve)$"];
  nwr["amenity"][name]; nwr["shop"][name]; nwr["office"][name]; nwr["healthcare"][name]; nwr["craft"][name];
  nwr["tourism"~"^(hotel|motel|museum|gallery|attraction|guest_house|hostel)$"][name];
  nwr["leisure"~"^(fitness_centre|sports_centre|ice_rink|stadium|golf_course|swimming_pool|bowling_alley)$"][name];
  nwr["leisure"="playground"]; nwr["leisure"="garden"]["garden:type"="community"];
  nwr["amenity"="toilets"]; node["emergency"="defibrillator"];
  node["natural"="tree"];
);
out geom qt;''',
}
for name, q in QUERIES.items():
    data = urllib.parse.urlencode({"data": q}).encode()
    for k in range(6):
        url = SERVERS[k % len(SERVERS)]
        try:
            req = urllib.request.Request(url, data=data, headers={"User-Agent": "kw-transit-planner-build (github.com/randyharris1999-cloud/kw-trip-planner)"})
            with urllib.request.urlopen(req, timeout=1000) as r: j = json.load(r)
            if j.get("remark") and "error" in j["remark"].lower(): raise RuntimeError(j["remark"][:200])
            break
        except Exception as e:
            print(f"  {name}: {url} failed ({e}); retrying"); time.sleep(20 * (k + 1))
    else:
        raise SystemExit(f"{name}: every Overpass server failed")
    json.dump(j, open(os.path.join(out, name + ".json"), "w"), separators=(",", ":"))
    print(f"{name}: {len(j['elements'])} elements")
