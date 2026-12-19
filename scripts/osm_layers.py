"""OpenStreetMap layers for the app (called by build_data.py): buildings, water, parks, trees and places,
in the same formats as 15-Minute Guelph's data. Places are the Layers menu's categories plus every other named
business, so search finds "Tim Hortons" or "Home Hardware". © OpenStreetMap contributors, ODbL."""
import json, math, os, collections

def build(SRC, OUT, g):
    proj, unproj, nearest_node, NX, NY, ngrid, NCELL, dump, E5, KX, KY = (g[k] for k in
        ("proj", "unproj", "nearest_node", "NX", "NY", "ngrid", "NCELL", "dump", "E5", "KX", "KY"))
    pb, po = os.path.join(SRC, "osm_buildings.json"), os.path.join(SRC, "osm_other.json")
    if not os.path.exists(po):
        print("no OpenStreetMap places this week: places, water, parks and trees left as they are"); return False
    els = json.load(open(po))["elements"]; bels = json.load(open(pb))["elements"] if os.path.exists(pb) else None
    INSIDE = 400   # metres from the walking network: anything further is outside Kitchener-Waterloo

    # ---------- geometry helpers ----------
    def way_pts(el): return [(p["lon"], p["lat"]) for p in (el.get("geometry") or []) if p]
    def join_rings(lines):
        """join member ways end to end into closed rings"""
        lines = [l[:] for l in lines if len(l) >= 2]; rings = []
        key = lambda p: (round(p[0], 7), round(p[1], 7))
        while lines:
            cur = lines.pop()
            while key(cur[0]) != key(cur[-1]):
                for i, l in enumerate(lines):
                    if key(l[0]) == key(cur[-1]): cur += l[1:]; lines.pop(i); break
                    if key(l[-1]) == key(cur[-1]): cur += l[::-1][1:]; lines.pop(i); break
                else: break
            if len(cur) >= 4 and key(cur[0]) == key(cur[-1]): rings.append(cur)
        return rings
    def polys_of(el):
        """[(outer, [holes])] in lon/lat"""
        if el["type"] == "poly": return [([tuple(p) for p in poly[0]], [[tuple(p) for p in h] for h in poly[1:]]) for poly in el["polys"] if poly and len(poly[0]) >= 4]
        if el["type"] == "way":
            pts = way_pts(el)
            return [(pts, [])] if len(pts) >= 4 and pts[0] == pts[-1] else []
        if el["type"] == "relation":
            outer = join_rings([way_pts(m) for m in el.get("members", []) if m.get("type") == "way" and m.get("role") in ("outer", "")])
            inner = join_rings([way_pts(m) for m in el.get("members", []) if m.get("type") == "way" and m.get("role") == "inner"])
            out = [(o, []) for o in outer]
            for h in inner:
                for o in out:
                    if pip_ll(h[0], o[0]): o[1].append(h); break
            return out
        return []
    def pip(x, y, ring):
        ins = False
        for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
            if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1: ins = not ins
        return ins
    def pip_ll(p, ring): return pip(p[0], p[1], ring)
    def area_m2(ring):
        xy = [proj(*p) for p in ring]
        return 0.5 * abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(xy, xy[1:] + xy[:1])))
    def centre(el):
        if el["type"] == "node": return el["lon"], el["lat"]
        if el["type"] == "poly":
            r = el["polys"][0][0]; return sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r)
        b = el.get("bounds")
        if b: return (b["minlon"] + b["maxlon"]) / 2, (b["minlat"] + b["maxlat"]) / 2
        pts = way_pts(el) or [p for m in el.get("members", []) for p in way_pts(m)]
        if not pts: return None
        return sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
    def in_kw(lon, lat): return nearest_node(*proj(lon, lat))[1] <= INSIDE
    def thin(ring, tol_m, delta=True):
        out = [ring[0]]
        for p in ring[1:]:
            q = out[-1]
            if math.hypot((p[0] - q[0]) * KX, (p[1] - q[1]) * KY) >= tol_m: out.append(p)
        flat = []; px = py = 0
        for x, y in ((E5(p[0]), E5(p[1])) for p in out):
            if delta: flat += [x - px, y - py]; px, py = x, y
            else: flat += [x, y]
        return flat, len(out)
    def buffer_line(pts, half):
        """a thin polygon around a line (for creeks and rivers drawn as lines)"""
        xy = [proj(*p) for p in pts]; L, R = [], []
        for i, (x, y) in enumerate(xy):
            a = xy[max(0, i - 1)]; b = xy[min(len(xy) - 1, i + 1)]
            dx, dy = b[0] - a[0], b[1] - a[1]; n = math.hypot(dx, dy) or 1
            ox, oy = -dy / n * half, dx / n * half
            L.append(unproj(x + ox, y + oy)); R.append(unproj(x - ox, y - oy))
        ring = L + R[::-1]; return ring + [ring[0]]

    # ---------- buildings ----------
    bl = []
    for el in (bels or []):
        for outer, _ in polys_of(el):
            c = outer[0]
            if not in_kw(*c) or area_m2(outer) < 12: continue
            flat, n = thin(outer, 1.2)
            if n >= 3: bl.append(flat)
    if bels is not None: dump("buildings", bl); print("buildings", len(bl))
    else: print("no OpenStreetMap buildings this week: buildings left as they are")

    # ---------- water: lakes, ponds, river banks, and creeks drawn as lines ----------
    wl = []; WIDTH = {"river": 9, "canal": 5, "stream": 2.5}
    for el in els:
        t = el.get("tags", {}); nm = t.get("name", "")
        if t.get("natural") == "water" or t.get("waterway") == "riverbank":
            if t.get("water") in ("pool", "swimming_pool") or t.get("leisure") == "swimming_pool": continue
            for outer, holes in polys_of(el):
                a = area_m2(outer)
                if a < 50 or not in_kw(*outer[0]): continue
                wl.append([nm, round(a), [thin(r, 2)[0] for r in [outer] + holes]])
        elif t.get("waterway") in WIDTH and t.get("tunnel") not in ("yes", "culvert") and t.get("layer", "0") >= "0":
            pts = way_pts(el)
            if len(pts) < 2 or not in_kw(*pts[len(pts) // 2]): continue
            ring = buffer_line(pts, WIDTH[t["waterway"]]); wl.append([nm, round(area_m2(ring)), [thin(ring, 2)[0]]])
    dump("water", wl); print("water", len(wl), sorted({w[0] for w in wl if w[0]})[:12])

    # ---------- parks: green areas, names and their entrances on the walking network ----------
    def segd(px, py, x1, y1, x2, y2):
        dx, dy = x2 - x1, y2 - y1; L = dx * dx + dy * dy
        t = 0 if L == 0 else max(0, min(1, ((px - x1) * dx + (py - y1) * dy) / L))
        return math.hypot(px - x1 - t * dx, py - y1 - t * dy)
    parks = []
    for el in els:
        t = el.get("tags", {})
        if t.get("leisure") not in ("park", "nature_reserve", "dog_park"): continue
        polys = polys_of(el)
        if not polys or not in_kw(*polys[0][0][0]): continue
        access = set(); area = 0; rings = []
        for outer, _ in polys:
            ring = [proj(*p) for p in outer]; area += area_m2(outer)
            xs = [q[0] for q in ring]; ys = [q[1] for q in ring]
            for gx in range(int((min(xs) - 30) // NCELL), int((max(xs) + 30) // NCELL) + 1):
                for gy in range(int((min(ys) - 30) // NCELL), int((max(ys) + 30) // NCELL) + 1):
                    for j in ngrid.get((gx, gy), ()):
                        x, y = NX[j], NY[j]
                        if pip(x, y, ring) or min(segd(x, y, *a, *b) for a, b in zip(ring, ring[1:])) <= 30: access.add(j)
            rings.append(thin(outer, 4, delta=False)[0])
        if area < 200: continue
        if not access:
            best = min((nearest_node(*proj(*p)) for outer, _ in polys for p in outer[::5]), key=lambda q: q[1]); access = {best[0]}
        parks.append([t.get("name", ""), "", round(area), sorted(int(a) for a in access), rings])
    print("parks", len(parks), "named", sum(1 for p in parks if p[0]))

    # ---------- places ----------
    NICE = {"doityourself": "Hardware", "fast_food": "Fast food", "ice_cream": "Ice cream", "place_of_worship": "Place of worship", "car_repair": "Car repair",
            "estate_agent": "Real estate", "beauty": "Beauty salon", "hairdresser": "Hair salon", "variety_store": "Variety store", "department_store": "Department store",
            "mall": "Shopping mall", "fuel": "Gas station", "bank": "Bank", "post_office": "Post office", "car_wash": "Car wash", "childcare": "Child care"}
    title = lambda v: NICE.get(v) or v.replace("_", " ").replace(";", ", ").capitalize()
    def addr(t):
        n, s = t.get("addr:housenumber", ""), t.get("addr:street", "")
        return f"{n} {s}".strip() if s else ""
    def classify(t):
        a, sh, le, he = t.get("amenity", ""), t.get("shop", ""), t.get("leisure", ""), t.get("healthcare", "")
        if a in ("cafe", "restaurant", "fast_food", "pub", "bar", "ice_cream", "food_court") or sh == "bakery":
            return "food", title(a or sh)
        if sh in ("supermarket", "grocery", "greengrocer"): return "grocery", title(sh)
        if a == "pharmacy" or sh == "chemist": return "pharmacy", "Pharmacy"
        if a in ("doctors", "clinic", "hospital") or he in ("doctor", "clinic", "centre", "hospital"): return "health", title(a or he)
        if a == "library": return "facility", "Library"
        if a == "community_centre": return "facility", "Community Centre"
        if le == "ice_rink": return "facility", "Arena"
        if t.get("tourism") == "museum": return "facility", "Museum"
        if a == "arts_centre": return "facility", "Arts"
        if a in ("school", "college", "university"):
            nm = t.get("name", "").lower()
            kind = "Post Secondary" if a != "school" else "Secondary" if any(w in nm for w in ("secondary", "collegiate", "high school")) else "Elementary"
            return "school", [kind, t.get("operator", "")]
        if a == "toilets": return ("restroom", "Portable" if t.get("portable") == "yes" else "Permanent") if t.get("access", "yes") in ("yes", "public", "customers", "permissive") else (None, None)
        if le == "garden": return "garden", "Community"
        if t.get("emergency") == "defibrillator": return "aed", t.get("defibrillator:location", "")
        if le == "playground": return "playground", "Playground"
        if t.get("name") and (a or sh or t.get("office") or he or t.get("craft") or t.get("tourism") or le):
            if t.get("tourism") in ("information", "viewpoint", "picnic_site", "artwork") and not (a or sh): return None, None
            if le in ("pitch", "track", "picnic_table", "slipway", "firepit", "outdoor_seating", "common") and not (a or sh): return None, None
            if a in ("parking", "bench", "waste_basket", "bicycle_parking", "parking_entrance", "vending_machine", "post_box", "recycling", "shelter", "telephone", "atm", "drinking_water", "fountain", "charging_station", "parking_space", "motorcycle_parking", "loading_dock"): return None, None
            return "biz", title(sh or a or t.get("office") or he or t.get("craft") or t.get("tourism") or le)
        return None, None
    places = {k: [] for k in ("school", "facility", "restroom", "garden", "aed", "grocery", "pharmacy", "health", "food", "playground", "biz")}
    seen = set()
    for el in els:
        t = el.get("tags", {})
        if t.get("natural") == "tree" or t.get("leisure") in ("park", "nature_reserve", "dog_park") and "amenity" not in t: continue
        k, extra = classify(t)
        if not k: continue
        c = centre(el)
        if not c: continue
        n, d = nearest_node(*proj(*c))
        if d > INSIDE: continue
        nm = t.get("name") or {"restroom": "Public restroom", "aed": "AED", "playground": "Playground", "garden": "Community garden"}.get(k, "")
        if not nm: continue
        sig = (k, nm, round(c[0], 3), round(c[1], 3))
        if sig in seen: continue
        seen.add(sig)
        places[k].append([nm, addr(t), E5(c[0]), E5(c[1]), int(n), round(d), extra])
    dump("places", {"parks": parks, **places})
    print("places", {k: len(v) for k, v in places.items()})

    # ---------- trees (mapped trees in OpenStreetMap; the cities' inventories can replace this later) ----------
    sp_names = []; sp_idx = {}; T = {"species": sp_names, "lon": [], "lat": [], "sp": [], "dbh": []}
    for el in els:
        t = el.get("tags", {})
        if t.get("natural") != "tree" or el["type"] != "node" or not in_kw(el["lon"], el["lat"]): continue
        s = (t.get("species:en") or t.get("genus:en") or t.get("species") or t.get("genus") or "Tree").strip()
        if s not in sp_idx: sp_idx[s] = len(sp_names); sp_names.append(s)
        try: dbh = round(float(t.get("circumference", "0").split()[0]) / math.pi * 100)
        except ValueError: dbh = 0
        T["lon"].append(E5(el["lon"])); T["lat"].append(E5(el["lat"])); T["sp"].append(sp_idx[s]); T["dbh"].append(dbh)
    dump("trees", T); print("trees", len(T["lon"]))
    return True
