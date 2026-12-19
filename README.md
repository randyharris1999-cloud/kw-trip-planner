# KW Transit Planner

Plan a trip, look up any route or stop, and watch Grand River Transit's buses and ION move in Kitchener-Waterloo. It's a copy of the Guelph Transit Planner (same look, same features), running on Region of Waterloo open data and GRT's schedule and live feeds.

## What it does

The same as Guelph Transit Planner:

- **Plan**: the trip plans itself once both ends are filled in. Type an address, a stop number, a stop name or a station (such as Fairway Station: the planner uses whichever of its stops suits the trip), use your location, or tap the map. Up to three bus options plus walking, with step-by-step legs, transfers and live delays. One-tap trips **To UW** (University of Waterloo Station) and **To Downtown** (Kitchener Central Station).
- **Buses**: every route as a colour-coded number with a count of its buses on the road, each direction with its stops and the next bus at each, and next departures at any stop with live delays.
- **Map**: live buses and ION trains, updated every 15 seconds and animated along their routes. All routes drawn faded; the ones you've picked stand out.
- **Day, sunset and night looks** that follow the sun over Kitchener-Waterloo.
- Add it to a phone's home screen to use it like an app.

## Where the data comes from

| Data | Source | Updates |
|---|---|---|
| Schedule, stops, routes | GRT GTFS, two feeds joined by `scripts/merge_gtfs.py`: buses `webapps.regionofwaterloo.ca/api/grt-routes/api/staticfeeds/1`, ION light rail `…/staticfeeds/2` | Every Monday (GitHub Action) |
| Live buses and ION, predictions | GRT GTFS-realtime: buses `…/api/vehiclepositions/1` and `…/tripupdates/1`, ION `…/vehiclepositions/2` and `…/tripupdates/2`, joined by the Cloudflare Worker in `worker/` | Live, every 15 to 30 s |
| Service alerts | GRT GTFS-realtime `…/api/alerts` through the same Worker | Every 2 minutes |
| Streets, trails, addresses | Region of Waterloo Open Data | Every Monday (GitHub Action) |
| Walkways and pathways | City of Kitchener Walkability layer, City of Waterloo Trails and Pathways | Every Monday (GitHub Action) |
| Businesses and places (search and the Layers menu), buildings, water, parks, trees | © OpenStreetMap contributors (ODbL): Geofabrik's daily Ontario file, cut to Kitchener-Waterloo with osmium in the GitHub Action, read by `scripts/fetch_osm.py`, built by `scripts/osm_layers.py` | Every Monday (GitHub Action) |

Only Kitchener and Waterloo are on the map. GRT stops more than 300 m from a Kitchener or Waterloo street (Cambridge, the townships) are left out.

GRT's old combined live feeds (`…/api/vehiclepositions` and `…/tripupdates` with no number) stopped updating on Feb 16, 2026. Use the numbered ones above.

Route colours: GRT's schedule gives every route the same blue, so the app gives each route its own colour from a fixed palette (ION light rail dark blue, ION bus lighter blue).

## Search

The From and To boxes find addresses, stops and stations, and any named business or place in OpenStreetMap: shops, restaurants, banks, offices, clinics, schools, libraries, parks. OpenStreetMap is good in Kitchener-Waterloo but not complete: a business that's missing there is missing here. Anyone can add one at openstreetmap.org, and it shows up after the next Monday build.

## Swapping in Region and City layers

Buildings, water, parks and trees come from OpenStreetMap for now. Any of them can switch to a Region of Waterloo, City of Kitchener or City of Waterloo layer (an ArcGIS REST layer address) by adding it to `scripts/fetch_region.py` and building it in `scripts/build_data.py` instead.

## What's in the folder

| Path | What it is |
|---|---|
| `index.html` | The app, built from `src/` |
| `config.js` | Live-data setting: the relay address |
| `src/` | App source in numbered parts (styles, layout, map, planner, live buses) |
| `scripts/merge_gtfs.py` | Joins GRT's bus and ION schedules |
| `scripts/build_gtfs.py` | GRT GTFS → `data/gtfs/*.json` |
| `scripts/fetch_region.py` | Downloads the Region and City layers into `sources/` |
| `scripts/fetch_osm.py` | Reads the OpenStreetMap cut-out the Action makes |
| `scripts/build_data.py` | Builds `data/graph.json`, `addresses.json`, `streetnames.json` and `transit.json` |
| `scripts/osm_layers.py` | Builds `data/places.json`, `buildings.json`, `water.json` and `trees.json` from OpenStreetMap |
| `scripts/build_html.py` | Joins `src/` into `index.html` |
| `scripts/build_icons.py` | Makes `icons/` and `manifest.webmanifest` (needs Playwright) |
| `data/build-log.txt` | What the last data build found (counts, field names, service days) |
| `worker/`, `wrangler.toml` | The Cloudflare Worker that relays GRT's live feeds (GRT's feed doesn't allow browsers to read it directly) |
| `.github/workflows/gtfs.yml` | The weekly data build |

## Editing

Change files in `src/`, then run `python scripts/build_html.py` to rebuild `index.html`. To rebuild the data by hand:

```
unzip bus.zip -d gtfs1; unzip ion.zip -d gtfs2
python3 scripts/merge_gtfs.py gtfs gtfs1 gtfs2
python3 scripts/build_gtfs.py gtfs data/gtfs
python3 scripts/fetch_region.py sources
python3 scripts/build_data.py sources data
python3 scripts/build_html.py
```

Or run **Update GRT schedule and map data** from the Actions tab.

Links can be shared: `?from=200 King Street West&to=stop 1078`, `?tab=routes&route=7`, `?tab=stops&stop=1000`.

## Copyright

© 2026 Randy Harris. All rights reserved. See `LICENSE`. An independent project built on open data. Not an official Region of Waterloo or Grand River Transit service.
