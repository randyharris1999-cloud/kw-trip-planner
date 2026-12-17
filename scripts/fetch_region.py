"""Download the Kitchener-Waterloo layers the walking network and address search are built from.
Region of Waterloo open data (streets, trails, addresses) plus the City of Kitchener and City of Waterloo
walkway / pathway layers: the same services the first KW Trip Planner read live in the browser.
Usage: python3 scripts/fetch_region.py sources      (writes sources/*.geojson)"""
import json, os, sys, time, urllib.parse, urllib.request

out = sys.argv[1] if len(sys.argv) > 1 else "sources"
os.makedirs(out, exist_ok=True)
MUNI = ("Kitchener", "Waterloo")
inn = lambda f: f"{f} IN ({','.join(repr(m) for m in MUNI)})"

LAYERS = {
    # streets: every active road in Kitchener + Waterloo, freeways and ramps included (drawn, not walked)
    "streets": ("https://utility.arcgis.com/usrsvcs/servers/ab85e142e5de445aa75a678b049048dd/rest/services/OpenData/OpenData/MapServer/2",
                f"({inn('LeftMunicipality')} OR {inn('RightMunicipality')}) AND LifeStatus = 'Active'", "*"),
    "trails": ("https://utility.arcgis.com/usrsvcs/servers/32365c5c24d240fb9a5aed926a5d7a9f/rest/services/OpenData/OpenData/MapServer/8",
               inn("Municipality"), "*"),
    "addresses": ("https://utility.arcgis.com/usrsvcs/servers/d4d0c6dedec14e59930688f3830776c6/rest/services/OpenData/OpenData/MapServer/1",
                  f"{inn('Municipality')} AND UnitNumber IS NULL AND IsPrimary = 'Yes'", "FullAddress,Municipality"),
    # City of Kitchener walkability network: everything except plain sidewalks (the street centrelines cover those)
    "paths_kitchener": ("https://services1.arcgis.com/qAo1OsXi67t7XgmS/arcgis/rest/services/Walkability/FeatureServer/0",
                        "CATEGORY = 'PATHWAYS' OR SUBCATEGORY IN ('WALKWAY','LINK (PEDESTRIAN)','LINK (MUT)','CROSSWALK')", "CATEGORY,SUBCATEGORY,FEATURE_TYPE"),
    # City of Waterloo trails, multi-use paths and walkways
    "paths_waterloo": ("https://services.arcgis.com/ZpeBVw5o1kjit7LT/arcgis/rest/services/Trails_and_Pathways/FeatureServer/0",
                       "LIFECYCLESTATUS = 'Active'", "PATH_TYPE"),
}

def get(url, tries=5):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "kw-transit-planner-build"}), timeout=120) as r:
                j = json.load(r)
            if "error" in j: raise RuntimeError(j["error"])
            return j
        except Exception as e:
            if k == tries - 1: raise
            print("  retry", k + 1, e); time.sleep(3 * (k + 1))

def fetch(name, url, where, fields, page=1000):
    feats, off = [], 0
    while True:
        q = urllib.parse.urlencode({"where": where, "outFields": fields, "outSR": 4326, "geometryPrecision": 6,
                                    "orderByFields": "OBJECTID", "resultOffset": off, "resultRecordCount": page, "f": "geojson"})
        j = get(f"{url}/query?{q}")
        got = j.get("features") or []
        feats += got; off += len(got)
        if not got or (len(got) < page and not (j.get("properties") or {}).get("exceededTransferLimit")): break
    json.dump({"type": "FeatureCollection", "features": feats}, open(os.path.join(out, name + ".geojson"), "w"), separators=(",", ":"))
    keys = sorted((feats[0].get("properties") or {}).keys()) if feats else []
    print(f"{name}: {len(feats)} features; fields: {', '.join(keys)}")
    return feats

for name, (url, where, fields) in LAYERS.items():
    try: fetch(name, url, where, fields)
    except Exception as e:
        # the walkway layers are extras: carry on without one if its city's server is down
        if name.startswith("paths_"): print(f"{name}: skipped ({e})")
        else: raise
