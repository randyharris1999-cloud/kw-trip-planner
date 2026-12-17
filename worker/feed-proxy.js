// Cloudflare Worker: relays Grand River Transit's GTFS-Realtime feeds to the browser with CORS headers.
// Endpoints: /vehicles  /tripupdates  /alerts
// GRT publishes buses (…/1) and ION light rail (…/2) as separate feeds. /vehicles and /tripupdates return both
// joined into one feed: two protobuf messages written one after the other read as a single message with every
// entity from both, so the app needs no change.
// Responses are edge-cached for 10 s, so many phones share one upstream request.
const API = 'https://webapps.regionofwaterloo.ca/api/grt-routes/api/';
const UPSTREAM = {
  vehicles:    [API + 'vehiclepositions/1', API + 'vehiclepositions/2'],
  tripupdates: [API + 'tripupdates/1', API + 'tripupdates/2'],
  alerts:      [API + 'alerts']
};
// Sites allowed to read the relay (your GitHub Pages site + local testing).
const ALLOWED = [
  'https://randyharris1999-cloud.github.io',
  'https://raw.githack.com',
  'http://localhost:8000'
];

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED.includes(origin) ? origin : ALLOWED[0],
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Vary': 'Origin'
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    const kind = new URL(request.url).pathname.replace(/^\/+|\/+$/g, '');
    const urls = UPSTREAM[kind];
    if (!urls) return new Response('Use /vehicles, /tripupdates or /alerts', { status: 404, headers: cors });

    // fetch every part; a part that fails is left out, so buses still show if ION's feed is down (and the reverse)
    const parts = await Promise.all(urls.map(async u => {
      try { const r = await fetch(u, { cf: { cacheTtl: 10, cacheEverything: true } }); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; }
      catch (e) { return null; }
    }));
    const ok = parts.filter(Boolean);
    if (!ok.length) return new Response('Upstream error', { status: 502, headers: cors });
    const body = new Uint8Array(ok.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of ok) { body.set(p, o); o += p.length; }
    return new Response(body, { headers: { ...cors, 'Content-Type': 'application/x-protobuf', 'Cache-Control': 'public, max-age=10' } });
  }
};
