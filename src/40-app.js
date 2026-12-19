/* ======================= KW Transit Planner ======================= */
const WALK_AREA = 10;                  // minutes: "Buses within a 10-minute walk" of the start
const MAXW = 15 * WALK;                // longest walk to or from a bus, metres
const cityWide = () => false;          // (labels module asks)
const S = { mode:"map", tab:"plan", from:null, to:null, walk:null, opts:null, opt:0, route:null, rhub:null, rdir:null, stop:null, bus:null, when:"now", day:"weekday", t:8*3600 };
let D = {}, map, base, legend, pins = {}, meMarker = null, meCircle = null;

/* ---------- data ---------- */
// file sizes in bytes, written in by scripts/build_html.py so the loading screen can show real progress
const DATA_BYTES = /*DATA_BYTES*/{};
// a fingerprint of the data files (also written in by build_html.py): a new data build gets new addresses, so phones never reuse an old copy
const DATA_VER = /*DATA_VER*/"";
// buildings, water and trees only decorate the map: they load after the app opens, so it's usable sooner
const LATER = ["buildings","water","trees"];
const SPL = { got:0, sum:Object.entries(DATA_BYTES).filter(([n]) => !LATER.includes(n)).reduce((a,[,b]) => a+b, 0) };
function splashAdd(n){ SPL.got += n; const f = $("splashFill"); if(f && SPL.sum) f.style.transform = `scaleX(${Math.min(1, SPL.got/SPL.sum).toFixed(3)})`; }
function hideSplash(){ const s = $("splash"); if(!s) return; splashAdd(SPL.sum);
  requestAnimationFrame(() => requestAnimationFrame(() => { s.classList.add("done"); setTimeout(() => s.remove(), 350); })); }
function splashError(){ $("splashMsg").textContent = "Couldn't load the map data. Check your connection and try again.";
  $("splashRetry").hidden = false; $("splashRetry").onclick = () => location.reload(); }
// fetch a data file, counting bytes as they arrive
async function getData(n, quiet=false){
  const r = await fetch("data/" + n + ".json" + (DATA_VER ? "?v=" + DATA_VER : "")); if(!r.ok) throw new Error(n);
  if(quiet || !r.body || !r.body.getReader){ const j = await r.json(); if(!quiet) splashAdd(DATA_BYTES[n] || 0); return j; }
  const rd = r.body.getReader(), parts = []; let len = 0;
  for(;;){ const {done, value} = await rd.read(); if(done) break; parts.push(value); len += value.length; splashAdd(value.length); }
  const buf = new Uint8Array(len); let o = 0; for(const p of parts){ buf.set(p, o); o += p.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}
async function load(){
  const names = ["graph","places","addresses","transit","streetnames"];
  D.buildings = []; D.water = []; D.trees = {lon:[], lat:[]};
  const later = Promise.all(LATER.map(n => getData(n, true).catch(() => null)));   // starts now, alongside the rest
  const res = await Promise.all(names.map(getData));
  names.forEach((n,i) => D[n] = res[i]);
  decode();
  later.then(r => { LATER.forEach((n,i) => { if(r[i]) D[n] = r[i]; }); decodeBase(); if(base) base.draw(); });
  // hills (LIDAR): optional, the app works on flat ground without them
  try { const ev = await getData("elev");
    if(ev.cab.length === D.E){ D.cAB = Float64Array.from(ev.cab, v => v/10); D.cBA = Float64Array.from(ev.cba, v => v/10);
      D.eup = Float32Array.from(ev.up, v => v/10); D.edn = Float32Array.from(ev.dn, v => v/10); D.hill = ev.hillshade; loadHillshade(); } } catch(e){}
}
/* ---------- hillshade (from the LIDAR ground model) ---------- */
let HILL = null, _hillKey = "";
function loadHillshade(){ const img = new Image(); img.onload = () => { HILL = {img, cv:null}; if(base) base.draw(); }; img.src = D.hill.file; }
function hillCanvas(dark){ const key = dark ? "d" : "l"; if(HILL.cv && _hillKey===key) return HILL.cv;
  const {img} = HILL, c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext("2d"); x.drawImage(img, 0, 0); const id = x.getImageData(0, 0, c.width, c.height), p = id.data;
  const SH = dark ? 0.6 : 0.34, HI = dark ? 0.08 : 0.26;      // shadow and sunlit strength
  for(let i=0;i<p.length;i+=4){ const d = (p[i]-128)/127;
    if(d < 0){ p[i]=p[i+1]=p[i+2]=dark? 0 : 40; p[i+3] = Math.min(255, -d*SH*255); } else { p[i]=p[i+1]=p[i+2]=255; p[i+3] = Math.min(255, d*HI*255); } }
  x.putImageData(id, 0, 0); HILL.cv = c; _hillKey = key; return c; }
function drawHills(ctx,X,Y,z){ if(!HILL || !SHOWP.has("hills")) return; const [w,s,e,n] = D.hill.bounds;
  const x0=X(mercX(w)), x1=X(mercX(e)), y0=Y(mercY(n)), y1=Y(mercY(s));
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.globalAlpha = z>=17 ? .35 : z>=16 ? .55 : z>=15 ? .8 : 1;
  ctx.drawImage(hillCanvas(isDark()), x0, y0, x1-x0, y1-y0); ctx.restore(); }
// delta-encoded lon/lat ring -> web-mercator xs, ys
const decRing = fl => { const xs=[],ys=[]; let x=0,y=0; for(let j=0;j<fl.length;j+=2){ x+=fl[j]; y+=fl[j+1]; xs.push(mercX(x/1e5)); ys.push(mercY(y/1e5)); } return [xs,ys]; };
function decode(){
  const g = D.graph; const N = g.nodes.length / 2; D.N = N;
  D.nlon = new Float64Array(N); D.nlat = new Float64Array(N); D.nmx = new Float64Array(N); D.nmy = new Float64Array(N);
  for(let i=0;i<N;i++){ const lon=g.nodes[2*i]/1e5, lat=g.nodes[2*i+1]/1e5; D.nlon[i]=lon; D.nlat[i]=lat; D.nmx[i]=mercX(lon); D.nmy[i]=mercY(lat); }
  const E = g.edges.length / 4; D.E = E;
  D.ea = new Int32Array(E); D.eb = new Int32Array(E); D.el = new Float64Array(E); D.ec = new Uint8Array(E);
  const deg = new Int32Array(N);
  for(let e=0;e<E;e++){ D.ea[e]=g.edges[4*e]; D.eb[e]=g.edges[4*e+1]; D.el[e]=g.edges[4*e+2]; D.ec[e]=g.edges[4*e+3]; deg[D.ea[e]]++; deg[D.eb[e]]++; }
  D.off = new Int32Array(N+1); for(let i=0;i<N;i++) D.off[i+1]=D.off[i]+deg[i];
  D.adjN = new Int32Array(D.off[N]); D.adjE = new Int32Array(D.off[N]); const fill = D.off.slice(0,N);
  for(let e=0;e<E;e++){ const a=D.ea[e],b=D.eb[e]; D.adjN[fill[a]]=b; D.adjE[fill[a]++]=e; D.adjN[fill[b]]=a; D.adjE[fill[b]++]=e; }
  D.eoff = new Int32Array(E+1); let tot=0;
  for(let e=0;e<E;e++){ tot += 2 + g.geom[e].length/2; D.eoff[e+1]=tot; }
  D.gx = new Float64Array(tot); D.gy = new Float64Array(tot);
  for(let e=0;e<E;e++){ let k=D.eoff[e]; D.gx[k]=D.nmx[D.ea[e]]; D.gy[k++]=D.nmy[D.ea[e]];
    const gg=g.geom[e]; for(let j=0;j<gg.length;j+=2){ D.gx[k]=mercX(gg[j]/1e5); D.gy[k++]=mercY(gg[j+1]/1e5); }
    D.gx[k]=D.nmx[D.eb[e]]; D.gy[k]=D.nmy[D.eb[e]]; }
  // places (searchable, and drawn as small icons when zoomed in)
  const P = D.places; D.pts = {};
  const mk = r => ({name:r[0], addr:r[1], lon:r[2]/1e5, lat:r[3]/1e5, node:r[4], conn:r[5], extra:r[6], mx:mercX(r[2]/1e5), my:mercY(r[3]/1e5)});
  for(const k of ["school","facility","restroom","garden","aed","biz",...OSM_CATS]) D.pts[k] = (P[k]||[]).map(mk);
  D.parks = P.parks.map(p => { const rings = p[4].map(fl => { const xs=[],ys=[]; for(let j=0;j<fl.length;j+=2){ xs.push(mercX(fl[j]/1e5)); ys.push(mercY(fl[j+1]/1e5)); } return [xs,ys]; });
    let cx=0,cy=0,n=0; rings.forEach(r=>{ r[0].forEach((x,i)=>{cx+=x;cy+=r[1][i];n++;}); });
    return {name:p[0], addr:p[1], area:p[2], access:p[3], rings, mx:cx/n, my:cy/n}; });
  // addresses
  const A = D.addresses; const NA = A.text.length; D.NA = NA;
  D.amx = new Float64Array(NA); D.amy = new Float64Array(NA); D.ax = new Float64Array(NA); D.ay = new Float64Array(NA);
  for(let i=0;i<NA;i++){ const lon=A.lon[i]/1e5, lat=A.lat[i]/1e5; D.amx[i]=mercX(lon); D.amy[i]=mercY(lat); D.ax[i]=(lon-LON0)*KX; D.ay[i]=(lat-LAT0)*KY; }
  D.akey = A.text.map(t => t.toLowerCase());
  D.agrid = new Map(); for(let i=0;i<NA;i++){ const k=Math.floor(D.ax[i]/100)+":"+Math.floor(D.ay[i]/100); let a=D.agrid.get(k); if(!a) D.agrid.set(k,a=[]); a.push(i); }
  // transit
  const R = D.transit;
  D.stops = R.stops.map((s,i) => ({i, code:s[0], name:s[1], lon:s[2]/1e5, lat:s[3]/1e5, node:s[4], conn:s[5], mx:mercX(s[2]/1e5), my:mercY(s[3]/1e5), key:s[1].toLowerCase()}));
  D.foot = Array.from({length:D.stops.length}, () => []);
  for(let i=0;i<R.foot.length;i+=3) D.foot[R.foot[i]].push([R.foot[i+1], R.foot[i+2]]);
  D.days = {};
  for(const [k,v] of Object.entries(R.days)) D.days[k] = { trips:v.trips, ids:v.ids || [], shape:v.shape || null, head:v.head, headsigns:v.headsigns, c:Int32Array.from(v.conns) };
  D.shapes = R.shapes.map(([ri, fl]) => { const xs=[],ys=[]; for(let j=0;j<fl.length;j+=2){ xs.push(mercX(fl[j]/1e5)); ys.push(mercY(fl[j+1]/1e5)); } return {route:ri, xs, ys}; });
  D.snames = D.streetnames.names;
  D.hwy = (D.streetnames.hwy||[]).map(([ramp,fl]) => { const [xs,ys]=decRing(fl); return {ramp, xs, ys}; });
  D.sseg = D.streetnames.segs.map(([ni,cls,fl]) => { const [xs,ys]=decRing(fl); return {name:D.snames[ni], cls, xs, ys}; }).sort((a,b)=>b.cls-a.cls);
  decodeBase();
}
// basemap decoration: trees, buildings, water (again once they arrive)
function decodeBase(){
  const T = D.trees; const NT = T.lon.length; D.NT = NT; D.tmx = new Float64Array(NT); D.tmy = new Float64Array(NT);
  for(let i=0;i<NT;i++){ D.tmx[i]=mercX(T.lon[i]/1e5); D.tmy[i]=mercY(T.lat[i]/1e5); }
  // basemap
  D.bld = D.buildings.map(fl => { const [xs,ys]=decRing(fl); return {xs,ys,x0:Math.min(...xs),x1:Math.max(...xs),y0:Math.min(...ys),y1:Math.max(...ys)}; });
  D.wat = D.water.map(([name,area,rings]) => { const rr=rings.map(decRing); const [xs,ys]=rr[0]; return {name:name.replace(/\s*\(.*\)/,""), area, rings:rr, x0:Math.min(...xs),x1:Math.max(...xs),y0:Math.min(...ys),y1:Math.max(...ys)}; });
  D.trailNodes = [];
}

/* ---------- transit lookups ---------- */
const RT = ri => D.transit.routes[ri];
const regular = ri => /^\d+$/.test(RT(ri)[0]) || /^\d+ U$/.test(RT(ri)[0]);
const chip = (ri, extra="") => { const R=RT(ri); return `<span class="rchip" style="background:${R[2]};color:${routeInk(R)}${extra}">${esc(R[0])}</span>`; };
const headText = (day, h) => (D.days[day].headsigns[h] || "").replace(/^\d+[A-Z]?\s+/, "").replace(/\bOf Waterloo\b/g, "of Waterloo").replace(/\bUniveristy\b/g, "University");
const _rs2 = {};
// per day: route -> Set(stops), stop -> Set(routes), route -> Map(head -> trip count)
function idx(day){ if(_rs2[day]) return _rs2[day]; const d=D.days[day], c=d.c, rStops=new Map(), sRoutes=Array.from({length:D.stops.length},()=>new Set()), heads=new Map();
  for(let k=0;k<c.length;k+=5){ const ri=d.trips[c[k+4]]; let s=rStops.get(ri); if(!s) rStops.set(ri, s=new Set()); s.add(c[k+2]); s.add(c[k+3]); sRoutes[c[k+2]].add(ri); sRoutes[c[k+3]].add(ri); }
  d.trips.forEach((ri,ti) => { let m=heads.get(ri); if(!m) heads.set(ri, m=new Map()); m.set(d.head[ti], (m.get(d.head[ti])||0)+1); });
  return _rs2[day] = {rStops, sRoutes, heads}; }
function firstAt(c, t){ let lo=0, hi=c.length/5; while(lo<hi){ const m=(lo+hi)>>1; if(c[m*5] < t) lo=m+1; else hi=m; } return lo*5; }
const liveDay = () => todayType();
const liveOK = day => (LIVE && (LIVE.relay || PREVIEW)) && day === todayType();
// departures at stops (Set) between t0 and t1, grouped by route + headsign: [{route, head, si, items:[{t, sched, delay, ti}]}]
function departures(stopSet, day, t0, t1, rankOf){
  const d=D.days[day], c=d.c, groups=new Map(), live=liveOK(day), from = t0 - (live? 900 : 0);
  for(let k=firstAt(c, from); k<c.length && c[k] < t1; k+=5){ const si=c[k+2]; if(!stopSet.has(si)) continue; const ti=c[k+4], key=d.trips[ti]+"|"+d.head[ti];
    let g=groups.get(key); const rank = rankOf ? rankOf(si) : 0;
    if(!g || rank < g.rank){ g={route:d.trips[ti], head:d.head[ti], si, rank, items:[]}; groups.set(key,g); }
    if(si===g.si) g.items.push({sched:c[k], ti}); }
  for(const g of groups.values()) g.items = g.items.map(it => { const p = live? predict(day, it.ti, g.si, it.sched) : null; return {...it, t: p? p.t : it.sched, delay: p? p.delay : null}; })
      .filter(it => it.t >= t0 - 30 && it.t < t1 + (live? 900 : 0)).sort((a,b) => a.t-b.t);
  return [...groups.values()].filter(g => g.items.length).sort((a,b) => a.items[0].t - b.items[0].t); }
const delayBadge = it => it.delay == null ? "" : Math.abs(it.delay) < 60 ? `<span class="ontime">on time</span>` : it.delay > 0 ? `<span class="late">${Math.round(it.delay/60)} min late</span>` : `<span class="ontime">${-Math.round(it.delay/60)} min early</span>`;
/* ---------- countdowns: any <span class="cd" data-t="…"> ticks every second ---------- */
// buses: "14 min", then "4m 32s" in the last 10 minutes, "Due" in the last 30 s; "leave" countdowns end at "now"
function cdText(t, k){ const s = Math.round(t - nowSec());
  if(k==="leave") return s <= 15 ? "now" : "in " + cdSpan(s);
  if(k==="in") return s < -30 ? "has left" : s <= 30 ? "due now" : "in " + cdSpan(s);
  if(s < -30) return "left"; if(s <= 30) return "Due"; return cdSpan(s); }
function cdSpan(s){ return s < 90 ? "1 min" : s < 3600 ? Math.round(s/60) + " min" : Math.floor(s/3600) + " h " + Math.round(s%3600/60) + " min"; }
function cdState(t){ const s = t - nowSec(); return s < -30 ? "gone" : s <= 30 ? "due" : s < 120 ? "soon" : ""; }
const cd = (t, k="") => `<span class="cd ${cdState(t)}" data-t="${Math.round(t)}"${k ? ` data-k="${k}"` : ""}>${cdText(t, k)}</span>`;
function tickCD(){ let stale = false;
  for(const el of document.querySelectorAll(".cd[data-t]")){ const t=+el.dataset.t, k=el.dataset.k, st=cdState(t);
    const txt=cdText(t, k); if(el.textContent!==txt) el.textContent=txt;
    if(!el.classList.contains(st || "x")) { el.classList.remove("soon","due","gone"); if(st) el.classList.add(st); if(st==="gone" && !k && !el.closest("#planOut .opt")) stale = true; } }
  if(stale) refreshPanel(); }   // a departure has gone: refresh the list so the next bus moves up
// trip countdowns only make sense when the trip is for today and starts in the next two hours
const tripCD = o => !o.walkOnly && S.planDay===todayType() && o.leave - nowSec() > -600 && o.leave - nowSec() < 7200;
const minsAway = t => { const m = Math.round((t - nowSec())/60); return m <= 0 ? "now" : m < 60 ? m + " min" : fmtT(t); };
function depRows(list, opts={}){
  return list.slice(0, opts.max||8).map((g,gi) => { const R=RT(g.route);
    return `<div class="dep"><button class="rchips" data-route="${g.route}" data-head="${g.head}" style="all:unset;cursor:pointer">${chip(g.route)}</button><span class="lbl">${esc(headText(opts.day, g.head) || R[1])}<div>${opts.sub ? opts.sub(g) : ""}</div></span><span class="times">${g.items.slice(0,3).map((it,ii) => (opts.arrives ? (ii===0 && it.t - nowSec() < 3600 ? `<span class="arr">${cd(it.t)}</span>` : fmtT(it.t)) : opts.rel && it.t - nowSec() < 3600 ? minsAway(it.t) : fmtT(it.t)) + delayBadge(it)).join("<br>")}</span></div>`; }).join(""); }
function alertHTML(al){ if(!al.length) return ""; const one = a => `<details class="alert"><summary>${WARN_SVG}<span>${esc(a.head)}</span></summary>${a.desc ? `<p>${esc(a.desc)}</p>` : ""}</details>`;
  if(al.length <= 2) return `<div class="alerts">${al.map(one).join("")}</div>`;
  return `<div class="alerts"><details class="alert"><summary>${WARN_SVG}<span>${al.length} service alerts for these buses</span></summary><div class="alerts" style="margin:8px 0 0">${al.map(one).join("")}</div></details></div>`; }

/* ---------- places, endpoints and search ---------- */
function nearestNodeLL(lon, lat){ const x=(lon-LON0)*KX, y=(lat-LAT0)*KY;
  if(!D.ngrid){ D.ngrid=new Map(); D.nxp=new Float64Array(D.N); D.nyp=new Float64Array(D.N);
    for(let i=0;i<D.N;i++){ D.nxp[i]=(D.nlon[i]-LON0)*KX; D.nyp[i]=(D.nlat[i]-LAT0)*KY; const k=Math.floor(D.nxp[i]/100)+":"+Math.floor(D.nyp[i]/100); let a=D.ngrid.get(k); if(!a) D.ngrid.set(k,a=[]); a.push(i); } }
  let best=-1, bd=Infinity; for(let r=1;r<=8 && (best<0 || bd > (r-1)*100*(r-1)*100);r++){ for(let gx=-r;gx<=r;gx++) for(let gy=-r;gy<=r;gy++){ const a=D.ngrid.get((Math.floor(x/100)+gx)+":"+(Math.floor(y/100)+gy)); if(a) for(const i of a){ const d=(D.nxp[i]-x)**2+(D.nyp[i]-y)**2; if(d<bd){bd=d;best=i;} } } }
  return [best, Math.sqrt(bd)]; }
/* ---------- snapping onto the walking network ----------
   A start, destination or stop joins the network at the closest spot on the closest path or sidewalk, not at
   the closest junction, so a walk doesn't run past its stop to a corner and back, or cut across a block. */
const MS = 40075016.686 * Math.cos(LAT0 * Math.PI / 180), MX0 = mercX(LON0), MY0 = mercY(LAT0);   // metres per web-mercator unit here
const toMx = mx => (mx-MX0)*MS, toMy = my => (my-MY0)*MS;
function edgeGrid(){ if(D.egrid) return D.egrid; const g = D.egrid = new Map(), C = 50;
  for(let e=0;e<D.E;e++) for(let k=D.eoff[e]; k<D.eoff[e+1]-1; k++){
    const x0=toMx(D.gx[k]), y0=toMy(D.gy[k]), x1=toMx(D.gx[k+1]), y1=toMy(D.gy[k+1]);
    for(let cx=Math.floor(Math.min(x0,x1)/C); cx<=Math.floor(Math.max(x0,x1)/C); cx++) for(let cy=Math.floor(Math.min(y0,y1)/C); cy<=Math.floor(Math.max(y0,y1)/C); cy++){
      const key=cx+":"+cy; let a=g.get(key); if(!a) g.set(key, a=[]); if(a[a.length-1]!==k) a.push(k); } }
  return g; }
// geometry index k -> its edge (built once)
function segEdge(){ if(D.kedge) return D.kedge; const ke = D.kedge = new Int32Array(D.gx.length); for(let e=0;e<D.E;e++) for(let k=D.eoff[e]; k<D.eoff[e+1]; k++) ke[k]=e; return ke; }
function snapLL(lon, lat){ const g=edgeGrid(), ke=segEdge(), C=50, px=toMx(mercX(lon)), py=toMy(mercY(lat)), cx0=Math.floor(px/C), cy0=Math.floor(py/C);
  let best=null, bd=Infinity;
  for(let r=0; r<=8; r++){ if(best && bd < (r-1)*C) break;
    for(let gx=-r; gx<=r; gx++) for(let gy=-r; gy<=r; gy++){ if(Math.max(Math.abs(gx),Math.abs(gy))!==r) continue; const a=g.get((cx0+gx)+":"+(cy0+gy)); if(!a) continue;
      for(const k of a){ const x0=toMx(D.gx[k]), y0=toMy(D.gy[k]), dx=toMx(D.gx[k+1])-x0, dy=toMy(D.gy[k+1])-y0, L2=dx*dx+dy*dy;
        const t = L2 ? Math.max(0, Math.min(1, ((px-x0)*dx + (py-y0)*dy)/L2)) : 0, qx=x0+t*dx, qy=y0+t*dy, d=Math.hypot(px-qx, py-qy);
        if(d < bd){ bd=d; best={k, t}; } } } }
  if(!best) { const [n,c]=nearestNodeLL(lon,lat); return snapNode(n, c); }
  const {k, t} = best, e = ke[k];
  // how far along the edge (0 at ea, 1 at eb), by its drawn length
  let tot=0, upto=0; for(let j=D.eoff[e]; j<D.eoff[e+1]-1; j++){ const l=Math.hypot(toMx(D.gx[j+1])-toMx(D.gx[j]), toMy(D.gy[j+1])-toMy(D.gy[j])); if(j<k) upto+=l; else if(j===k) upto+=t*l; tot+=l; }
  return {e, k, f: tot ? upto/tot : 0, mx: D.gx[k]+t*(D.gx[k+1]-D.gx[k]), my: D.gy[k]+t*(D.gy[k+1]-D.gy[k]), conn: bd}; }
// joining at a junction (a park entrance, say)
function snapNode(n, conn=0){ const e = D.adjE[D.off[n]], atA = D.ea[e]===n;
  return {e, k: atA ? D.eoff[e] : D.eoff[e+1]-2, f: atA ? 0 : 1, mx:D.nmx[n], my:D.nmy[n], conn}; }
const snapOf = o => o.sn || (o.sn = o.access!=null ? snapNode(o.access, 0) : snapLL(o.lon, o.lat));
const costAB = e => (D.cAB || D.el)[e], costBA = e => (D.cBA || D.el)[e];
// search seeds for a snapped point: walking away from it (reverse=false) or towards it (reverse=true)
function seedsOf(sn, reverse=false){ const {e, f, conn} = sn;
  return reverse ? [[D.ea[e], conn + f*costAB(e)], [D.eb[e], conn + (1-f)*costBA(e)]] : [[D.ea[e], conn + f*costBA(e)], [D.eb[e], conn + (1-f)*costAB(e)]]; }
const walkFrom = (o, limit=Infinity) => dijkstra(seedsOf(snapOf(o)), limit), walkTo = (o, limit=Infinity) => dijkstra(seedsOf(snapOf(o), true), limit, true);
// walking cost between a search tree's root and a snapped point, and which end of the point's edge it goes through
function reachOf(T, o){ const sn=snapOf(o), {e, f, conn} = sn, a=D.ea[e], b=D.eb[e];
  const da = T.dist[a] + f*(T.reverse ? costBA(e) : costAB(e)), db = T.dist[b] + (1-f)*(T.reverse ? costAB(e) : costBA(e));
  return da <= db ? {d: da+conn, n:a, side:"a"} : {d: db+conn, n:b, side:"b"}; }
const walkCost = (T, o) => reachOf(T, o).d;
// the drawn line from an edge end to the snapped spot: end node first, snapped spot last
function partial(sn, side){ const out=[], {e, k} = sn;
  if(side==="a"){ for(let j=D.eoff[e]; j<=k; j++) out.push([D.gx[j], D.gy[j]]); }
  else { for(let j=D.eoff[e+1]-1; j>k; j--) out.push([D.gx[j], D.gy[j]]); }
  out.push([sn.mx, sn.my]); return out; }
function rootOf(T, node){ let u=node, guard=0; while(guard++<20000){ const e=T.pred[u]; if(e<0) return u; u = D.ea[e]===u ? D.eb[e] : D.ea[e]; } return u; }
// a tree's path as pieces of edges, root -> node, each piece oriented the way it's walked
function treeChain(T, node){ const out=[]; let u=node, guard=0;
  while(guard++<20000){ const e=T.pred[u]; if(e<0) break; const a=D.ea[e], from = a===u ? D.eb[e] : a, seg=[];
    for(let k=D.eoff[e];k<D.eoff[e+1];k++) seg.push([D.gx[k],D.gy[k]]); const ab = from===a; if(!ab) seg.reverse();   // from -> u
    out.push({e, ab, pts:seg}); u=from; }
  return out.reverse(); }
const flip = pc => ({e:pc.e, ab:!pc.ab, frac:pc.frac, pts:pc.pts.slice().reverse()});
// slope of an edge walked a->b (ab) or b->a, from the LIDAR climb and descent: + uphill, - downhill
function edgeSlope(e, ab){ if(!D.eup || e<0 || D.el[e] < 12) return 0; const up = ab ? D.eup[e] : D.edn[e], dn = ab ? D.edn[e] : D.eup[e];
  return up >= dn ? up/D.el[e] : -dn/D.el[e]; }
// a full walk drawn along the network: from point P to point Q, using tree T rooted at P (forward) or at Q (reverse).
// Returns the line, a slope for each of its segments, its length, climb and descent, and its steepest parts.
function walkLine(T, P, Q){ const pin = o => [mercX(o.lon), mercY(o.lat)], sp=snapOf(P), sq=snapOf(Q);
  let pieces = null, len = 0, up = 0, dn = 0;
  // both on the same stretch of path: just walk along it
  if(sp.e===sq.e){ const g=[]; const lo=Math.min(sp.k,sq.k), hi=Math.max(sp.k,sq.k); for(let j=lo+1;j<=hi;j++) g.push([D.gx[j],D.gy[j]]); const fwd = sp.f <= sq.f; if(!fwd) g.reverse();
    const direct = sp.conn + sq.conn + Math.abs(sp.f-sq.f)*D.el[sp.e];
    if(direct <= (T.reverse ? walkCost(T, P) : walkCost(T, Q)) + 1){ pieces = [{e:-1, pts:[pin(P), [sp.mx,sp.my]]}, {e:sp.e, ab:fwd, frac:Math.abs(sp.f-sq.f), pts:[[sp.mx,sp.my], ...g, [sq.mx,sq.my]]}, {e:-1, pts:[[sq.mx,sq.my], pin(Q)]}]; len = direct; } }
  if(!pieces){ const far = T.reverse ? P : Q, near = T.reverse ? Q : P, r = reachOf(T, far), root = rootOf(T, r.n), sn = snapOf(near), sf = snapOf(far);
    const rootSide = D.ea[sn.e]===root ? "a" : "b";
    // near spot -> root end of its edge, the tree path, far end -> far spot (all in tree order: near -> far)
    const nearPc = {e:sn.e, ab: rootSide!=="a", frac: rootSide==="a" ? sn.f : 1-sn.f, pts: partial(sn, rootSide).reverse()}, farPc = {e:sf.e, ab: r.side==="a", frac: r.side==="a" ? sf.f : 1-sf.f, pts: partial(sf, r.side)};
    pieces = [{e:-1, pts:[pin(near), [sn.mx,sn.my]]}, nearPc, ...treeChain(T, r.n), farPc, {e:-1, pts:[[sf.mx,sf.my], pin(far)]}];
    // a reverse tree is walked towards its root: turn the whole thing around
    if(T.reverse){ pieces = pieces.reverse().map(pc => pc.e<0 ? {e:-1, pts:pc.pts.slice().reverse()} : flip(pc)); }
    len = treeStats(T, r.n).len + sn.conn + sf.conn + D.el[sn.e]*(rootSide==="a" ? sn.f : 1-sn.f) + D.el[sf.e]*(r.side==="a" ? sf.f : 1-sf.f); }
  // flatten, with a slope per segment; note the steepest stretches worth mentioning (at least 12 m long)
  const pts=[], sg=[]; let steepUp=0, steepDn=0;
  for(const pc of pieces){ const sl = pc.e>=0 ? edgeSlope(pc.e, pc.ab) : 0;
    if(pc.e>=0 && D.eup){ const fr = pc.frac ?? 1; up += fr*(pc.ab ? D.eup[pc.e] : D.edn[pc.e]); dn += fr*(pc.ab ? D.edn[pc.e] : D.eup[pc.e]); } if(sl>steepUp) steepUp=sl; if(-sl>steepDn) steepDn=-sl;
    for(let j=0;j<pc.pts.length;j++){ if(pts.length && j===0){ const q=pts[pts.length-1]; if(q[0]===pc.pts[0][0] && q[1]===pc.pts[0][1]) continue; sg.push(0); } else if(j>0) sg.push(sl); pts.push(pc.pts[j]); } }
  return {pts, sg, len, up, dn, steepUp, steepDn}; }
function nearestAddress(lat,lon){ const x=(lon-LON0)*KX, y=(lat-LAT0)*KY; let best=-1, bd=Infinity;
  for(let r=1;r<=6 && best<0;r+=2) for(let gx=-r;gx<=r;gx++) for(let gy=-r;gy<=r;gy++){ const a=D.agrid.get((Math.floor(x/100)+gx)+":"+(Math.floor(y/100)+gy)); if(a) for(const i of a){ const d=(D.ax[i]-x)**2+(D.ay[i]-y)**2; if(d<bd){bd=d;best=i;} } }
  return bd < 120*120 ? best : -1; }
const epAddress = i => ({label:D.addresses.text[i], lat:D.addresses.lat[i]/1e5, lon:D.addresses.lon[i]/1e5, node:D.addresses.node[i], conn:D.addresses.conn[i]});
const epStop = si => { const s=D.stops[si]; return {label:s.name, sub:"Stop #"+s.code, lat:s.lat, lon:s.lon, node:s.node, conn:s.conn, stop:si, sn:snapOf(s)}; };
function epPoint(lat, lon, label){ const [node, conn] = nearestNodeLL(lon, lat); return {label, lat, lon, node, conn:Math.round(conn)}; }
const PLACE_LABEL = {school:"School", facility:"", restroom:"Restroom", garden:"Community garden", grocery:"Grocery", pharmacy:"Pharmacy", health:"Clinic", food:"Café or restaurant", playground:"Playground", aed:null, biz:""};   // biz: every other named business from OpenStreetMap (search only, not a layer)
// where a place is: its own address, else the closest street address within 250 m, else the closest street
function placeWhere(p, lat, lon){ if(p.addr) return p.addr;
  const x=(lon-LON0)*KX, y=(lat-LAT0)*KY; let best=-1, bd=250*250;
  for(let gx=-3;gx<=3;gx++) for(let gy=-3;gy<=3;gy++){ const a=D.agrid.get((Math.floor(x/100)+gx)+":"+(Math.floor(y/100)+gy)); if(a) for(const i of a){ const d=(D.ax[i]-x)**2+(D.ay[i]-y)**2; if(d<bd){bd=d;best=i;} } }
  if(best>=0) return "near " + D.addresses.text[best];
  const mx=mercX(lon), my=mercY(lat); let nm="", sd=Infinity;
  for(const sg of D.sseg) for(let j=0;j<sg.xs.length;j++){ const d=(sg.xs[j]-mx)**2+(sg.ys[j]-my)**2; if(d<sd){ sd=d; nm=sg.name; } }
  return nm ? "near " + nm : ""; }
function buildPlaces(){ D.placeIdx = []; const all = [];
  for(const [k,lbl] of Object.entries(PLACE_LABEL)){ if(lbl===null) continue; for(const p of D.pts[k]||[]){ if(!p.name || /^playground$/i.test(p.name)) continue;
    all.push({p, type: (k==="food" || k==="health" || k==="biz") && typeof p.extra==="string" && p.extra ? p.extra.replace(/^Cafe$/,"Café").replace(/^Doctors?$/,"Doctor's office") : lbl || p.extra || "", rank: k==="facility" || k==="school" ? 0 : ["restroom","garden","playground"].includes(k) ? 2 : 1, lat:p.lat, lon:p.lon, ep:() => ({lat:p.lat, lon:p.lon, node:p.node, conn:p.conn})}); } }
  for(const p of D.parks){ if(!p.name) continue; const [lat, lon] = unmerc(p.mx, p.my); all.push({p, type:"Park", rank:0, lat, lon, ep:() => { const e=epPoint(lat, lon, p.name); if(p.access.length){ e.node=p.access[0]; e.conn=0; e.access=p.access[0]; } return e; }}); }
  const count = new Map(); for(const r of all){ const k=r.p.name.toLowerCase(); count.set(k, (count.get(k)||0)+1); }
  const seen = new Set();
  for(const r of all){ const name=r.p.name, where=placeWhere(r.p, r.lat, r.lon), dup = count.get(name.toLowerCase()) > 1;
    const sub = [r.type, where].filter(Boolean).join(" · "), id = name + "|" + sub; if(seen.has(id)) continue; seen.add(id);
    // when several places share a name, the chosen one keeps its location in the box (e.g. "Tim Hortons, near 1045 Paisley Road")
    const label = dup && where ? `${name}, ${where}` : name;
    D.placeIdx.push({key:name.toLowerCase(), label:name, sub, rank:r.rank, ep:() => ({...r.ep(), label})}); }
  D.placeCount = count; }
const ABBR = {st:"street", rd:"road", ave:"avenue", av:"avenue", dr:"drive", cres:"crescent", cr:"crescent", ct:"court", crt:"court", pl:"place", blvd:"boulevard", pkwy:"parkway", ln:"lane", tr:"trail", trl:"trail", cir:"circle", sq:"square", hts:"heights", w:"west", e:"east", n:"north", s:"south"};
function searchAll(q, {stops=true, places=true, addresses=true}={}){
  q = q.toLowerCase().replace(/[.,#]/g," ").trim(); if(!q) return [];
  const toks = q.split(/\s+/), words = s => s.split(/[\s\-\/()]+/), out = [];
  const wordMatch = key => { const w = words(key); return toks.every(t => w.some(x => x.startsWith(t) || (ABBR[t] && x===ABBR[t]))); };
  // stations with several stops (Fairway Station, Conestoga Station...) also come up as one result, so the planner picks the stop
  if(stops && !/^\d+$/.test(q)){ for(const [name, g] of stations()) if(wordMatch(name.toLowerCase())) out.push({kind:"Stop", label:g.label, sub:`Any of ${g.n} platforms`, ep:() => stationEP(name), n:0}); }
  if(stops){ const num = /^\d+$/.test(q); for(const s of D.stops){ if(num ? s.code.startsWith(q) : wordMatch(s.key)) out.push({kind:"Stop", label:s.name, sub:"Stop #"+s.code, stop:s.i, ep:() => epStop(s.i), n:s.key.length}); if(out.length>=40) break; } }
  if(places && !/^\d+$/.test(q)){ const pl = [];
    for(const p of D.placeIdx) if(wordMatch(p.key)) pl.push({kind:"Place", label:p.label, sub:p.sub, ep:p.ep, n:p.key.length, rank:p.rank, starts:p.key.startsWith(q)});
    pl.sort((a,b) => (b.starts - a.starts) || a.rank - b.rank || a.n - b.n);
    // places whose name starts with what was typed come first, then stops, then the other places
    const lead = pl.filter(p => p.starts), rest = pl.filter(p => !p.starts); out.unshift(...lead); out.push(...rest); }
  if(addresses){ const at = toks.map(t => ABBR[t] || t), res = [];
    for(let i=0;i<D.NA && res.length<300;i++){ const w = D.akey[i].split(" "); let ok=true;
      for(let ti=0;ti<at.length;ti++){ const t=at[ti]; if(/^\d/.test(t) && ti===0){ if(w[0]!==t && !(at.length===1 && w[0].startsWith(t))){ ok=false; break; } } else if(!w.some(x => x.startsWith(t))){ ok=false; break; } }
      if(ok) res.push(i); }
    res.sort((a,b) => D.akey[a].length - D.akey[b].length).slice(0,8).forEach(i => out.push({kind:"Address", label:D.addresses.text[i], sub:"", ep:() => epAddress(i), n:99})); }
  return out; }

/* ---------- trip planner: walk + connection scan ---------- */
function scan(A, B, day, t0, dA, dB){
  const d=D.days[day], c=d.c, ns=D.stops.length, ea=new Float64Array(ns).fill(Infinity), jp=new Array(ns), tb=new Int32Array(d.trips.length).fill(-1), egress=new Float64Array(ns);
  const onA = new Set(A.stops||[]), onB = new Set(B.stops||[]);
  D.stops.forEach((s,si) => { const w = onA.has(si) ? 0 : walkCost(dA, s); if(w<=MAXW){ ea[si]=t0 + w/WALK*60; jp[si]={w}; } egress[si] = onB.has(si) ? 0 : walkCost(dB, s); });
  let best=Infinity, bestStop=-1; const tmax = t0 + 3*3600;
  const reach = (si, t) => { if(egress[si] <= MAXW){ const ta = t + egress[si]/WALK*60; if(ta < best){ best=ta; bestStop=si; } } };
  for(let k=firstAt(c, t0); k<c.length; k+=5){ const dep=c[k]; if(dep > tmax || dep >= best) break; const ti=c[k+4], a=c[k+2], b=c[k+3], arr=c[k+1];
    if(tb[ti] < 0){ if(ea[a] <= dep) tb[ti] = k; else continue; }
    if(arr < ea[b]){ ea[b]=arr; jp[b]={ti, kb:tb[ti], ka:k}; reach(b, arr);
      for(const [to,dur] of D.foot[b]) if(arr+dur < ea[to]){ ea[to]=arr+dur; jp[to]={from:b, dur}; } } }
  if(bestStop < 0) return null;
  const legs=[]; let s=bestStop;
  legs.push({type:"walk", d:egress[s], a:s, toEnd:true, t0:ea[s], t1:best, here:onB.has(s)});
  while(jp[s] && jp[s].w === undefined){ const j=jp[s];
    if(j.from !== undefined){ legs.unshift({type:"xfer", a:j.from, b:s, dur:j.dur}); s=j.from; continue; }
    const a=c[j.kb+2]; legs.unshift({type:"ride", ti:j.ti, route:d.trips[j.ti], head:d.head[j.ti], a, b:s, dep:c[j.kb], arr:c[j.ka+1]}); s=a; }
  const rides = legs.filter(l => l.type==="ride"); if(!rides.length) return null;
  const w0 = onA.has(s) ? 0 : walkCost(dA, D.stops[s]);
  legs.unshift({type:"walk", d:w0, b:s, fromStart:true, here:onA.has(s)});
  const leave = rides[0].dep - w0/WALK*60 - (onA.has(s) ? 0 : 60);   // a minute to spare at the stop
  legs[0].t0 = leave; legs[0].t1 = rides[0].dep;
  return {legs, rides, leave, arrive:best, key:rides.map(r => r.ti).join(",")}; }
function planTrip(A, B, day, t0){
  const dA = walkFrom(A), dB = walkTo(B);
  const near = (st, T) => st.map(si => [si, walkCost(T, D.stops[si])]).sort((a,b) => a[1]-b[1])[0][0];
  const wA = A.stops ? epStop(near(A.stops, dB)) : A, wB = B.stops ? epStop(near(B.stops, dA)) : B, dW = wA===A ? dA : walkFrom(wA);
  const sa=snapOf(wA), sb=snapOf(wB), walkM = Math.min(walkCost(dW, wB), sa.e===sb.e ? sa.conn + sb.conn + Math.abs(sa.f-sb.f)*D.el[sa.e] : Infinity), walkMin = walkM / WALK;
  const opts = []; let t = t0;
  for(let n=0; n<8 && opts.length<4; n++){ const o = scan(A, B, day, t, dA, dB); if(!o) break;
    if(!opts.some(p => p.key===o.key)) opts.push(o); t = o.leave + 120; }
  opts.sort((a,b) => a.arrive - b.arrive || b.leave - a.leave);
  for(let i=opts.length-1;i>=0;i--) if(opts.some((p,j) => j!==i && p.arrive <= opts[i].arrive && p.leave >= opts[i].leave && (p.arrive < opts[i].arrive || p.leave > opts[i].leave || j < i))) opts.splice(i,1);   // drop options another one beats
  let keep = opts.filter(o => o.arrive < t0 + walkMin*60 + 120);   // a bus has to beat walking
  if(keep.length > 3) keep = keep.slice(0,3);
  const walk = isFinite(walkM) && walkMin <= 45 ? {walkOnly:true, wA, wB, dW, legs:[{type:"walk", d:walkM, fromStart:true, toEnd:true, t0, t1:t0+walkMin*60}], leave:t0, arrive:t0+walkMin*60, rides:[]} : null;
  if(walk && (walkMin <= 12 || !keep.length)) keep.unshift(walk); else if(walk) keep.push(walk);
  // geometry and live times
  for(const o of keep){ for(const l of o.legs) legGeom(l, o, A, B, dA, dB, day);
    for(let i=o.legs.length-1;i>0;i--){ const a=o.legs[i-1], b=o.legs[i];
      if(a.type==="ride" && b.type==="ride" && a.route===b.route && a.b===b.a){ a.stay = {si:a.b, wait:b.dep-a.arr}; a.arr=b.arr; a.b=b.b; a.pts=a.pts.concat(b.pts); a.via=a.via.concat(b.via.slice(1)); a.head2=b.head; o.legs.splice(i,1); } }
    o.rides = o.legs.filter(l => l.type==="ride");
    if(liveOK(day)) for(const l of o.rides){ const p = predict(day, l.ti, l.a, l.dep); if(p) l.live = p; } }
  return keep; }
function legGeom(l, o, A, B, dA, dB, day){
  const set = w => { l.pts = w.pts; l.sg = w.sg; l.st = {len:w.len, up:w.up, dn:w.dn, steepUp:w.steepUp, steepDn:w.steepDn}; };
  if(l.type==="walk"){
    if(l.here){ l.pts = []; l.sg = null; l.st = null; return; }
    if(l.fromStart && l.toEnd) set(walkLine(o.dW || dA, o.wA || A, o.wB || B));
    else if(l.fromStart) set(walkLine(dA, A, D.stops[l.b]));
    else set(walkLine(dB, D.stops[l.a], B)); }
  else if(l.type==="xfer"){ const a=D.stops[l.a], b=D.stops[l.b]; set(walkLine(walkFrom(a, 3000), a, b)); }
  else { l.pts = rideGeom(day, l.ti, l.dep, l.arr); l.via = rideStops(day, l.ti, l.a, l.dep, l.b, l.arr); } }
function rideGeom(day, ti, dep, arr){ const gi = D.days[day].shape?.[ti]; if(gi == null) return [];
  const g = shapeGeo(gi), tl = tripTimeline(day, ti, gi); if(tl.length < 2) return [];
  const s0 = interp(tl, dep, 1, 0), s1 = interp(tl, arr, 1, 0), out=[]; const toM = p => [mercX(p.lon), mercY(p.lat)];
  out.push(toM(pointAt(g, s0))); for(let k=0;k<g.n;k++) if(g.s[k] > s0 && g.s[k] < s1) out.push([mercX(g.x[k]/KX+LON0), mercY(g.y[k]/KY+LAT0)]); out.push(toM(pointAt(g, s1)));
  return out; }
function rideStops(day, ti, a, dep, b, arr){ const seq = tripSeq(day).get(ti) || [], out=[]; let on=false;
  for(const [si,t] of seq){ if(!on && si===a && t===dep) on=true; if(on && (!out.length || out[out.length-1][0]!==si)) out.push([si,t]); if(on && si===b && t===arr) break; }
  return out; }

/* ---------- what is in focus (drives the bold routes, stops and bus fading) ---------- */
function focus(){
  if(S.bus){ const st=VS.get(S.bus); if(st && st.info){ const ri=D.transit.routes.indexOf(st.info.R); return {routes:new Set([ri]), bus:st}; } }
  if(S.tab==="plan" && S.opts && S.opts[S.opt] && !S.opts[S.opt].walkOnly) return {routes:new Set(S.opts[S.opt].rides.map(r => r.route)), trip:S.opts[S.opt]};
  if(S.tab==="routes" && S.route != null) return {routes:new Set([S.route]), route:S.route};
  if(S.tab==="stops" && S.stop != null) return {routes:idx(liveDay()).sRoutes[S.stop], stop:S.stop};
  return null; }
function busFocus(){ const F=focus();
  for(const [id, mk] of LV.markers){ const st=VS.get(id), ri = st && st.info ? D.transit.routes.indexOf(st.info.R) : -1;
    const on = !F || F.routes.has(ri); mk.setOpacity(on? 1 : .25); mk.setZIndexOffset(id===S.bus? 900 : on? 500 : 0);
    const el = mk.getElement(); if(el) el.classList.toggle("sel", id===S.bus); } }

/* ---------- drawing ---------- */
const _tsm = {};
function tshapeM(gi){ if(_tsm[gi]) return _tsm[gi]; const fl=D.transit.tshapes[gi], xs=[], ys=[]; for(let j=0;j<fl.length;j+=2){ xs.push(mercX(fl[j]/1e5)); ys.push(mercY(fl[j+1]/1e5)); } return _tsm[gi]={xs,ys}; }
function line(ctx,X,Y,xs,ys){ ctx.moveTo(X(xs[0]),Y(ys[0])); for(let j=1;j<xs.length;j++) ctx.lineTo(X(xs[j]),Y(ys[j])); }
function lineP(ctx,X,Y,pts){ if(!pts.length) return; ctx.moveTo(X(pts[0][0]),Y(pts[0][1])); for(let j=1;j<pts.length;j++) ctx.lineTo(X(pts[j][0]),Y(pts[j][1])); }
function cased(ctx, w, col, C, alpha=1){ ctx.strokeStyle=C.panel; ctx.lineWidth=w+3; ctx.globalAlpha=alpha; ctx.stroke(); ctx.strokeStyle=col; ctx.lineWidth=w; ctx.stroke(); ctx.globalAlpha=1; }
function routeGis(ri, head, day){ const d=D.days[day], s=new Set(); d.trips.forEach((r,ti) => { if(r===ri && (head==null || d.head[ti]===head) && d.shape && d.shape[ti]!=null) s.add(d.shape[ti]); }); return [...s]; }
function drawAll(ctx,X,Y,z,size){
  const C = drawBase(ctx,X,Y,z,size), sc = Math.pow(2, z-15), dark = isDark();
  const F = focus(), day = liveDay();
  // every route, faded
  ctx.lineCap="round"; ctx.lineJoin="round";
  for(const sh of D.shapes){ if(!regular(sh.route) || (F && F.routes.has(sh.route))) continue; ctx.beginPath(); line(ctx,X,Y,sh.xs,sh.ys);
    ctx.strokeStyle=RT(sh.route)[2]; ctx.globalAlpha = F? (dark? .16 : .12) : (dark? .32 : .26); ctx.lineWidth=Math.max(1.5, 2.6*sc); ctx.stroke(); ctx.globalAlpha=1; }
  // routes in focus
  if(F){ const w = Math.max(4, 5*sc);
    if(F.trip){ for(const ri of F.routes){ for(const sh of D.shapes) if(sh.route===ri){ ctx.beginPath(); line(ctx,X,Y,sh.xs,sh.ys); ctx.strokeStyle=RT(ri)[2]; ctx.globalAlpha=.4; ctx.lineWidth=Math.max(2,3*sc); ctx.stroke(); ctx.globalAlpha=1; } }
      const picked = S.leg==null ? null : S.leg==="end" ? "end" : F.trip.legs[S.leg];
      for(const l of F.trip.rides){ const on = !picked || picked===l, w = Math.min(11, Math.max(5, 7*sc)); ctx.beginPath(); lineP(ctx,X,Y,l.pts); cased(ctx, picked===l ? w*1.35 : w, RT(l.route)[2], C, on ? 1 : .45); } }
    else if(F.bus){ const gi = F.bus.info.ti!=null ? D.days[F.bus.info.day].shape?.[F.bus.info.ti] : null, ri=[...F.routes][0];
      if(gi!=null){ const s=tshapeM(gi); ctx.beginPath(); line(ctx,X,Y,s.xs,s.ys); cased(ctx, w, RT(ri)[2], C); }
      else for(const sh of D.shapes) if(sh.route===ri){ ctx.beginPath(); line(ctx,X,Y,sh.xs,sh.ys); cased(ctx, w, RT(ri)[2], C); } }
    else if(F.route!=null){ const gis = routeGis(F.route, S.rdir, day);
      if(gis.length) for(const gi of gis){ const s=tshapeM(gi); ctx.beginPath(); line(ctx,X,Y,s.xs,s.ys); cased(ctx, w, RT(F.route)[2], C); }
      else for(const sh of D.shapes) if(sh.route===F.route){ ctx.beginPath(); line(ctx,X,Y,sh.xs,sh.ys); cased(ctx, w, RT(F.route)[2], C); } }
    else { for(const sh of D.shapes) if(F.routes.has(sh.route)){ ctx.beginPath(); line(ctx,X,Y,sh.xs,sh.ys); cased(ctx, Math.max(2.5,3.6*sc), RT(sh.route)[2], C, .95); } } }
  // amenities, small and only when close in, so the buses stay the story
  drawPlaces(ctx,X,Y,z,size,F);
  // stops
  drawStops(ctx,X,Y,z,size,C,F);
  if(typeof drawLive==="function") drawLive(ctx,X,Y,z);
  drawLabels(ctx,X,Y,z,size,C);
  // walking legs of the chosen trip, on top: round dots, each with a thin halo, like footsteps on the map
  if(F && F.trip){ const picked = S.leg==null ? null : S.leg==="end" ? F.trip.legs[F.trip.legs.length-1] : F.trip.legs[S.leg];
    for(const l of F.trip.legs){ if(l.type==="ride" || !l.pts) continue; walkDots(ctx,X,Y,l.pts,sc,C, picked===l, !picked || picked===l, l.sg); }
    for(const l of F.trip.rides){ for(const si of [l.a, l.b]){ const s=D.stops[si]; ring(ctx, X(s.mx), Y(s.my), Math.min(10, Math.max(6, 6*sc)), RT(l.route)[2], C); } } }
  else if(S.tab==="plan" && S.opts && S.opts[S.opt] && S.opts[S.opt].walkOnly){ walkDots(ctx,X,Y,S.opts[S.opt].legs[0].pts,sc,C, S.leg!=null, true, S.opts[S.opt].legs[0].sg); }
}
// walking slope classes from the LIDAR: under 5% gentle, 5–8% moderate, 8% and up steep (steeper than an accessible ramp)
const SLOPE_COL = [null, "#E39A2D", "#D9472B"], slopeCls = g => Math.abs(g) >= .08 ? 2 : Math.abs(g) >= .05 ? 1 : 0;
function walkDots(ctx,X,Y,pts,sc,C,sel,on,sg){ if(!pts || pts.length<2) return;
  const d = Math.min(8, Math.max(4.5, 5*sc)) * (sel ? 1.2 : 1), gap = d*1.9;
  ctx.save(); ctx.lineCap="round"; ctx.lineJoin="round"; ctx.globalAlpha = on ? 1 : .45; ctx.setLineDash([0, gap]);
  ctx.beginPath(); lineP(ctx,X,Y,pts); ctx.strokeStyle=C.panel; ctx.lineWidth=d+3.5; ctx.stroke();
  // dots in runs of the same slope class, keeping the spacing continuous from run to run
  const base = C.ink; let i=0, run=0;
  while(i < pts.length-1){ const cls = sg ? slopeCls(sg[i]||0) : 0; let j=i;
    ctx.beginPath(); ctx.moveTo(X(pts[i][0]),Y(pts[i][1])); let L_=0;
    while(j < pts.length-1 && (sg ? slopeCls(sg[j]||0) : 0)===cls){ const x0=X(pts[j][0]), y0=Y(pts[j][1]), x1=X(pts[j+1][0]), y1=Y(pts[j+1][1]); ctx.lineTo(x1,y1); L_ += Math.hypot(x1-x0,y1-y0); j++; }
    ctx.lineDashOffset = -run; ctx.strokeStyle = cls ? SLOPE_COL[cls] : base; ctx.lineWidth = cls ? d*1.1 : d; ctx.stroke(); run += L_; i=j; }
  ctx.restore(); }
/* ---------- places layers (OpenStreetMap shops and services + City facilities) ---------- */
// key, label, D.pts list, CAT colour/glyph, min zoom, on by default
const PLACES = [
  ["food","Food & drink","food","food",15,true], ["grocery","Groceries","grocery","grocery",13,true], ["pharmacy","Pharmacies","pharmacy","pharmacy",14,true],
  ["health","Clinics & hospitals","health","health",14,true], ["community","Libraries & rec","facility","community",13,true], ["school","Schools","school","school",14,true],
  ["playground","Playgrounds","playground","playground",15,false], ["restroom","Restrooms","restroom","restroom",15,false], ["garden","Gardens","garden","garden",15,false], ["aed","AEDs","aed","aed",15,false] ];
const SHOWP = new Set();   // places and hills start hidden: the map opens showing just streets, stops and buses
const placeSize = z => z>=17? 20 : z>=16? 17 : z>=15? 14 : 12;
function drawPlaces(ctx,X,Y,z,size,F){ const px=placeSize(z);
  for(const [key,,list,cat,minZ] of [...PLACES].reverse()){ if(!SHOWP.has(key) || z<minZ) continue;
    for(const p of D.pts[list]||[]){ const x=X(p.mx), y=Y(p.my); if(x<-14||y<-14||x>size.x+14||y>size.y+14) continue;
      const sp=sprite(glyphFor(cat,p), CAT[cat].color, px), w=sp.width/(window.devicePixelRatio||1); ctx.globalAlpha = F? .55 : .95; ctx.drawImage(sp, x-w/2, y-w/2, w, w); } }
  ctx.globalAlpha=1;
  if(S.place){ const x=X(S.place.p.mx), y=Y(S.place.p.my); ctx.beginPath(); ctx.arc(x,y,px*.75+4,0,6.2832); ctx.lineWidth=3; ctx.strokeStyle=css("--ink"); ctx.stroke(); } }
function placeAt(cp){ const z=map.getZoom(), r=(placeSize(z)/2+4)**2; let best=null, bd=r;
  for(const [key,label,list,cat,minZ] of PLACES){ if(!SHOWP.has(key) || z<minZ) continue;
    for(const p of D.pts[list]||[]){ const q=map.latLngToContainerPoint([p.lat,p.lon]), d=(q.x-cp.x)**2+(q.y-cp.y)**2; if(d<bd){ bd=d; best={p, key, label, cat}; } } }
  return best; }
const CAT_NAME = {food:"", grocery:"Grocery store", pharmacy:"Pharmacy", health:"", community:"", school:"School", playground:"Playground", restroom:"Public restroom", garden:"Community garden", aed:"Defibrillator (AED)"};
function placePopup(hit){ const {p, cat} = hit; S.place = hit; base.draw();
  const kind = cat==="school" ? (p.extra && p.extra[0] ? p.extra[0]+" school" : "School") : (typeof p.extra==="string" && p.extra && !/^playground$/i.test(p.extra) ? p.extra : CAT_NAME[cat] || CAT[cat].label);
  const nm = p.name && !/^playground$/i.test(p.name) ? p.name : kind, wh = placeWhere(p, p.lat, p.lon);
  const ep = {label: (D.placeCount && D.placeCount.get(nm.toLowerCase()) > 1 || nm===kind) && wh ? `${nm}, ${wh}` : nm, lat:p.lat, lon:p.lon, node:p.node, conn:p.conn};
  // closest stops on foot
  const t = walkTo(p, 8*WALK), near=[]; D.stops.forEach(s => { const d=walkCost(t, s); if(d<=8*WALK) near.push([s.i,d]); }); near.sort((a,b)=>a[1]-b[1]);
  const day=liveDay(), I=idx(day), st = near.slice(0,2);
  const html = `<div class="mpop">${iconSVG(glyphFor(cat,p), CAT[cat].color, 26)}<b>${esc(ep.label)}</b><div class="pk">${esc(kind)}${placeWhere(p,p.lat,p.lon)? " · "+esc(placeWhere(p,p.lat,p.lon)) : ""}</div>
    ${st.length ? st.map(([si,d]) => `<button class="pst" data-m="stop" data-si="${si}"><span>${esc(D.stops[si].name)}<small> · ${mins(d/WALK*60)} min walk</small></span><span class="rs">${[...I.sRoutes[si]].slice(0,5).map(ri=>chip(ri)).join("")}</span></button>`).join("") : `<div class="pk">No bus stop within an 8-minute walk</div>`}
    <button data-m="to">Go here</button><button data-m="from">Start a trip here</button></div>`;
  const pop = L.popup({closeButton:true, closeButtonLabel:"Close", offset:[0,-8], maxWidth:280, autoPanPaddingTopLeft:[10,60]}).setLatLng([p.lat,p.lon]).setContent(html).openOn(map);
  pop.on("remove", () => { if(S.place===hit){ S.place=null; base.draw(); } });
  pop.getElement().addEventListener("click", ev => { const b=ev.target.closest("[data-m]"); if(!b) return; map.closePopup();
    if(b.dataset.m==="stop"){ openStop(+b.dataset.si); return; }
    if(S.tab!=="plan") setTab("plan"); setEnd(b.dataset.m, ep); }); }
const HILL_ICO = `<svg class="ico" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#7A6A55"/><path d="M4 17l5-7 3 4 2.5-3L20 17z" fill="#fff"/></svg>`;
const LAYERS_ICO = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2.5 8 12 13l9.5-5z M2.5 12.5 12 17.5l9.5-5 M2.5 16.5 12 21.5l9.5-5"/></svg>`;
// one "Layers" button on the map; everything that can be shown or hidden lives in its menu
function layerRow(key, label, on, ico=""){ return `<label class="lyr"><input type="checkbox" data-layer="${key}" ${on? "checked" : ""}>${ico}<span>${label}</span></label>`; }
function renderLayerChips(){ const lv = (LIVE || PREVIEW) ? LV.show : null;
  $("layers").innerHTML = `<button class="lyrbtn" id="lyrBtn" aria-expanded="false" aria-controls="lyrMenu">${LAYERS_ICO}<span>Layers</span></button>
  <div class="lyrmenu" id="lyrMenu" hidden>
    ${lv ? `<h4>Buses</h4>${layerRow("buses","Live buses",lv.buses)}` : ""}
    ${(() => { const rows = PLACES.filter(([,, list]) => (D.pts[list]||[]).length); return D.hill || rows.length ? `<h4>Places</h4>${D.hill ? layerRow("hills","Hills",SHOWP.has("hills"),HILL_ICO) : ""}${rows.map(([key,label,,cat]) => layerRow(key, label, SHOWP.has(key), iconSVG(cat==="community"?"library":cat, CAT[cat].color, 18))).join("")}` : ""; })()}
  </div>`; }
function setLayer(k, on){ const lv = typeof LV!=="undefined" ? LV.show : null;
  if(lv && k in lv){ lv[k]=on; if(k==="snow" && on && !LV.snow) loadSnow(); drawBuses(); }
  else on ? SHOWP.add(k) : SHOWP.delete(k);
  updateLegend(); base.draw(); redraw(); }
function ring(ctx,x,y,r,col,C){ ctx.beginPath(); ctx.arc(x,y,r,0,6.2832); ctx.fillStyle=C.panel; ctx.fill(); ctx.lineWidth=Math.max(2.5, r*.45); ctx.strokeStyle=col; ctx.stroke(); }
function drawStops(ctx,X,Y,z,size,C,F){
  const day=liveDay(), I=idx(day);
  let on = null, col = C.ink;
  if(F && F.route!=null){ on = new Set(); const d=D.days[day]; const seqs=tripSeq(day); d.trips.forEach((ri,ti) => { if(ri===F.route && (S.rdir==null || d.head[ti]===S.rdir)){ const q=seqs.get(ti); if(q) q.forEach(([si]) => on.add(si)); } }); col = RT(F.route)[2]; }
  else if(F && F.bus && F.bus.info.ti!=null){ on = new Set((tripSeq(F.bus.info.day).get(F.bus.info.ti)||[]).map(([si]) => si)); col = F.bus.R[2]; }
  const inView = (x,y) => x>-10 && y>-10 && x<size.x+10 && y<size.y+10;
  if(z>=14){ const r = z>=16? 0 : z>=15? 3.2 : 2.4;
    for(const s of D.stops){ if(on && on.has(s.i)) continue; const x=X(s.mx), y=Y(s.my); if(!inView(x,y)) continue;
      ctx.globalAlpha = F ? .55 : 1;
      if(z>=16){ const sp=sprite("bus", BUS_COLOR, 15, true), w=sp.width/(window.devicePixelRatio||1); ctx.drawImage(sp, x-w/2, y-w/2, w, w); }
      else { ctx.beginPath(); ctx.arc(x,y,r,0,6.2832); ctx.fillStyle=C.panel; ctx.fill(); ctx.lineWidth=1.4; ctx.strokeStyle=C.ink; ctx.stroke(); }
      ctx.globalAlpha=1; } }
  if(on && z>=12) for(const si of on){ const s=D.stops[si], x=X(s.mx), y=Y(s.my); if(inView(x,y)) ring(ctx, x, y, z>=15? 5 : 3.5, col, C); }
  // platform numbers at stops named "... Platform N" (none in GRT's data today) once the platforms spread apart
  if(z>=17){ const full = z>=18, boxes=[], font = getComputedStyle(document.body).getPropertyValue("--f-body") || "system-ui";
    ctx.save(); ctx.font = `700 ${full? 13 : 12}px ${font}`; ctx.textBaseline="middle"; ctx.lineJoin="round";
    for(const s of D.stops){ const m = /Platform (.+)$/.exec(s.name); if(!m) continue; const x=X(s.mx), y=Y(s.my); if(!inView(x,y)) continue;
      const t = full ? "Platform " + m[1] : m[1], w = ctx.measureText(t).width, gap = (S.to && S.to.stop===s.i) || (S.from && S.from.stop===s.i) || (S.tab==="stops" && S.stop===s.i) ? 20 : 11;
      const hit = bx => boxes.some(b => bx[0]<b[2] && bx[2]>b[0] && bx[1]<b[3] && bx[3]>b[1]);
      // right of the stop if there's room, else left of it, else leave it out
      let lx = x + gap, bx = [lx-2, y-8, lx+w+2, y+8]; if(hit(bx)){ lx = x - gap - w; bx = [lx-2, y-8, lx+w+2, y+8]; if(hit(bx)) continue; }
      boxes.push(bx); ctx.strokeStyle=C.panel; ctx.lineWidth=3.5; ctx.strokeText(t, lx, y); ctx.fillStyle=C.ink; ctx.fillText(t, lx, y); }
    ctx.restore(); }
  // the selected stop, or the stop a "find bus" tap is showing the bus heading to
  const hs = S.bus ? (S.busStop ?? null) : S.tab==="stops" ? S.stop : null;
  if(hs!=null && D.stops[hs]){ const s=D.stops[hs], x=X(s.mx), y=Y(s.my);
    ctx.beginPath(); ctx.arc(x,y,14,0,6.2832); ctx.fillStyle="rgba(0,166,229,.18)"; ctx.fill(); ring(ctx, x, y, 8, C.ink, C); }
}

/* ---------- legend ---------- */
// the legend is a small "Key" button on phones (tap to open) and open on bigger screens
let legendOpen = !matchMedia("(max-width:760px)").matches;
const Legend = L.Control.extend({ options:{position:"topright"}, onAdd(){ this._d=L.DomUtil.create("div","legend"); L.DomEvent.disableClickPropagation(this._d); L.DomEvent.disableScrollPropagation(this._d);
    this._d.addEventListener("click", e => { e.stopPropagation(); if(e.target.closest(".lgk")){ legendOpen = !legendOpen; setTimeout(() => this._paint(), 0); } }); return this._d; },
  set(html){ this._html = html + snowLegend(); this._paint(); },
  _paint(){ const h=(this._html||"").trim(); this._d.style.display = h ? "" : "none"; if(!h) return;
    this._d.classList.toggle("shut", !legendOpen);
    this._d.innerHTML = `<button class="lgk" aria-expanded="${legendOpen}">${legendOpen ? "Hide key" : "Map key"}</button>` + (legendOpen ? `<div class="lgb">${h}</div>` : ""); } });
function updateLegend(){ if(!legend) return;
  const o = S.tab==="plan" && S.opts && S.opts[S.opt];
  if(o && D.eup){ const has = [0,0,0]; for(const l of o.legs) if(l.sg) for(const g of l.sg) has[slopeCls(g)] = 1;
    if(has[1] || has[2]){ const row = (c, t) => `<div class="sl"><i style="background:${c}"></i>${t}</div>`;
      legend.set(`<b>Walking route</b>${row("var(--ink)", "Flat or gentle, under 5%")}${has[1]? row(SLOPE_COL[1], "Moderate, 5–8%") : ""}${has[2]? row(SLOPE_COL[2], "Steep, 8% or more") : ""}`); return; } }
  legend.set(""); }
function redraw(){ placePins(); updateLegend(); busFocus(); updateNextStop(); updateStepMarks(); updatePickHint(); if(base) base.draw(); }

/* ---------- pins ---------- */
const FLAG_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21V4 M7 4.5h10l-2.2 3.6L17 11.7H7" fill="#fff" stroke="#fff" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
function setPin(k, ep){ if(pins[k]){ pins[k].remove(); pins[k]=null; } if(!ep) return;
  pins[k] = L.marker([ep.lat, ep.lon], {icon:L.divIcon({className:"", html: k==="to" ? `<div class="ppin to">${FLAG_SVG}</div>` : `<div class="ppin"></div>`, iconSize: k==="to"? [30,30] : [22,22], iconAnchor: k==="to"? [15,15] : [11,11]}), keyboard:false, draggable:true, autoPan:true, title: k==="to"? "Drag to move your destination" : "Drag to move your start", zIndexOffset:1200}).addTo(map);
  pins[k].on("dragend", ev => { const ll=ev.target.getLatLng(), ai=nearestAddress(ll.lat, ll.lng); setEnd(k, tapPoint(ll), {view:false}); }); }
/* ---------- choosing a start or destination by tapping the map ----------
   In Plan, a tap fills whichever end is still empty (start first, then destination).
   The pin button in the destination box arms "pick" so the next tap replaces the destination. */
function pickTarget(){ if(S.tab!=="plan") return null; if(S.pick) return S.pick; if(!S.from) return "from"; if(!S.to) return "to"; return null; }
function updatePickHint(){ const t=pickTarget(), h=$("pickHint"); if(!h) return; h.hidden = !t;
  $("map").classList.toggle("picking", !!t); $("pickBtn").classList.toggle("on", S.pick==="to");
  if(t){ $("pickTxt").textContent = t==="to" ? "Tap the map to choose your destination" : "Tap the map to choose your start"; $("pickX").hidden = !S.pick; } }
function tapEndpoint(latlng, cp){ const hp=placeAt(cp); if(hp){ const p=hp.p; return {label:p.name && !/^playground$/i.test(p.name) ? p.name : CAT[hp.cat].label, lat:p.lat, lon:p.lon, node:p.node, conn:p.conn}; }
  const z=map.getZoom(); let best=-1, bd=(z>=16? 14 : 10)**2;
  if(z>=14) for(const s of D.stops){ const q=map.latLngToContainerPoint([s.lat,s.lon]), d=(q.x-cp.x)**2+(q.y-cp.y)**2; if(d<bd){bd=d;best=s.i;} }
  if(best>=0) return epStop(best);
  return tapPoint(latlng); }
function tapPoint(ll){ const ai=nearestAddress(ll.lat, ll.lng); if(ai>=0) return epAddress(ai);
  // nothing close: name it after the nearest street
  const mx=mercX(ll.lng), my=mercY(ll.lat); let best=null, bd=Infinity;
  for(const s of D.sseg) for(let j=0;j<s.xs.length;j++){ const d=(s.xs[j]-mx)**2+(s.ys[j]-my)**2; if(d<bd){ bd=d; best=s.name; } }
  return epPoint(ll.lat, ll.lng, best ? "Point near " + best : "Map point"); }

/* ---------- phones: pull the panel down to see just the map, pull (or tap) it back up ---------- */
const PEEK = 78;
function phone(){ return matchMedia("(max-width:760px)").matches; }
function peekText(){ if(S.tab==="plan" && S.opts && S.opts[S.opt]){ const o=S.opts[S.opt]; return `${fmtT(o.leave)} – ${fmtT(o.arrive)} · show the trip`; }
  return S.tab==="plan" ? "Show the trip planner" : "Show bus info"; }
function setMapFull(on){ const app=document.querySelector(".app"), m=$("map");
  m.classList.remove("dragging"); m.classList.add("settle"); m.style.height="";
  app.classList.toggle("mapfull", on); $("peek").hidden=!on; $("grab").setAttribute("aria-expanded", !on);
  if(on){ $("peekTxt").textContent = peekText(); window.scrollTo(0,0); }
  setTimeout(() => { m.classList.remove("settle"); map.invalidateSize({pan:false}); }, 240); }
function initPull(){
  const panel=$("panel"), m=$("map");
  $("grab").onclick = () => setMapFull(true); $("peek").onclick = () => setMapFull(false);
  let y0=null, x0=0, h0=0, drag=false, dy=0;
  panel.addEventListener("touchstart", e => { if(!phone() || e.touches.length!==1) return;
    const full = document.querySelector(".app").classList.contains("mapfull");
    // pull down from the top of the panel (or anywhere when the page is already at the top); never from a text box or menu
    if(!full && (window.scrollY > 2 && !e.target.closest(".grab"))) return;
    if(e.target.closest("input,select,textarea")) return;
    y0=e.touches[0].clientY; x0=e.touches[0].clientX; h0=m.getBoundingClientRect().height; drag=false; dy=0; }, {passive:true});
  panel.addEventListener("touchmove", e => { if(y0==null) return; const t=e.touches[0]; dy=t.clientY-y0; const dx=t.clientX-x0;
    const full = document.querySelector(".app").classList.contains("mapfull");
    if(!drag){ if(Math.abs(dy) < 8) return; if(Math.abs(dx) > Math.abs(dy) || (!full && dy<0) || (full && dy>0)){ y0=null; return; } drag=true; m.classList.add("dragging"); }
    e.preventDefault();
    const maxH = innerHeight - PEEK, minH = innerHeight*.46; m.style.height = Math.max(minH, Math.min(maxH, h0+dy)) + "px"; }, {passive:false});
  const end = () => { if(y0==null) return; y0=null; if(!drag) return; drag=false;
    const full = document.querySelector(".app").classList.contains("mapfull");
    setMapFull(full ? !(dy < -40) : dy > 70); };
  panel.addEventListener("touchend", end); panel.addEventListener("touchcancel", end);
  addEventListener("resize", () => { if(!phone() && document.querySelector(".app").classList.contains("mapfull")) setMapFull(false); });
}

/* ---------- tabs ---------- */
function setTab(t){ if(t==="buses") t = S.stop!=null || $("stopQ").value.trim() ? "stops" : "routes";
  S.tab=t; const bus = t!=="plan"; $("tabPlan").setAttribute("aria-selected", !bus); $("tabBuses").setAttribute("aria-selected", bus); $("pPlan").hidden = bus; $("pBuses").hidden = !bus; $("hubs").hidden = bus;
  $("routeOut").hidden = t!=="routes"; $("stopOut").hidden = t!=="stops"; showGrid();
  if(t==="routes") renderRoutes(); if(t==="stops") renderStop(); if(t==="plan") renderPlan();
  setPin("from", t==="plan" ? S.from : null); setPin("to", t==="plan" ? S.to : null); redraw(); syncURL(); }

/* ---------- PLAN ---------- */
let sugg=[], sActive=-1, sField=null;
function showSugg(field){ sField=field; const q=$(field+"Q").value; sugg = searchAll(q).slice(0, 9);
  if(field==="from" && "geolocation" in navigator && (!q || "my location".startsWith(q.toLowerCase()))) sugg.unshift({kind:"", label:"My location", sub:"Use this device's location", me:true});
  sActive = sugg.length? 0 : -1; const ul=$("sugg"); ul.style.top = field==="from" ? "46px" : "92px";
  if(!q && !sugg.length){ ul.hidden=true; return; }
  ul.innerHTML = sugg.length ? sugg.map((s,k) => `<li role="option" aria-selected="${k===sActive}" data-k="${k}"><span>${esc(s.label)}${s.sub? `<br><small>${esc(s.sub)}</small>` : ""}</span><span class="k">${s.kind}</span></li>`).join("") : `<li aria-disabled="true">Nothing in Kitchener-Waterloo matches that</li>`; ul.hidden=false; }
function hideSugg(){ $("sugg").hidden=true; sugg=[]; }
function pickSugg(k){ const s=sugg[k], f=sField; hideSugg(); if(!s) return;
  if(s.me){ locate(f); return; }
  setEnd(f, s.ep()); }
/* ---------- one-tap hub trips ---------- */
// each hub is the middle of its bus platforms, so the planner can use whichever platform suits the trip
const HUBS = {uw:{re:/^University of Waterloo Station\b/i, label:"UW (University of Waterloo Station)"}, downtown:{re:/^Central Station\b/, label:"Downtown Kitchener (Central Station)"}};
// a stop's station: GRT names every stop at a station the same ("Fairway Station"), sometimes with the corner after it
const stationOf = nm => { const b = nm.replace(/\s*\(.*\)\s*$/, "").trim(); return /(Station|Terminal)$/.test(b) ? b : null; };
let _st = null;
function stations(){ if(_st) return _st; _st = new Map();
  for(const s of D.stops){ const nm = stationOf(s.name); if(!nm) continue; const g = _st.get(nm) || {ss:[], n:0}; g.ss.push(s); g.n++; _st.set(nm, g); }
  for(const [name, g] of [..._st]){ if(g.n < 2) { _st.delete(name); continue; }
    const hub = Object.keys(HUBS).find(k => HUBS[k].re.test(name+" ")); g.label = hub ? HUBS[hub].label : name.replace(/\bOf\b/g, "of"); }
  return _st; }
function stationEP(name){ const g = stations().get(name); if(!g) return null; const hub = Object.keys(HUBS).find(k => HUBS[k].re.test(name+" "));
  if(hub) return hubEP(hub);
  const ep = epPoint(g.ss.reduce((t,s)=>t+s.lat,0)/g.n, g.ss.reduce((t,s)=>t+s.lon,0)/g.n, g.label); ep.stops = g.ss.map(s => s.i); return ep; }
function hubEP(k){ const h=HUBS[k]; if(!h) return null; const ss=D.stops.filter(s => { const nm=stationOf(s.name); return nm && h.re.test(nm+" "); }); if(!ss.length) return null;
  const ep = epPoint(ss.reduce((t,s)=>t+s.lat,0)/ss.length, ss.reduce((t,s)=>t+s.lon,0)/ss.length, h.label); ep.hub=k; ep.stops=ss.map(s => s.i); return ep; }
function goHub(k){ const ep=hubEP(k); if(!ep) return; hideSugg(); S.pick=null; if(S.tab!=="plan") setTab("plan");
  if(S.from && S.from.hub===k) S.from=null; // already starting there: start from where you are instead
  setEnd("to", ep, {go:!!S.from});
  if(S.from) return;
  if("geolocation" in navigator){ $("planOut").innerHTML = `<p class="empty" id="locWait">Finding your location… or type a start above.</p>`; locate("from"); }
  else $("fromQ").focus(); }
function updateHubs(){ for(const b of document.querySelectorAll(".hub[data-hub]")) b.setAttribute("aria-pressed", !!(S.to && S.to.hub===b.dataset.hub)); }
function setEnd(f, ep, {go=true, view=true}={}){ S[f]=ep; $(f+"Q").value = ep ? ep.label : ""; S.opts=null; S.opt=0;
  if(f==="from") S.walk = ep ? walkFrom(ep, (WALK_AREA+1)*WALK) : null;
  setPin(f, S.tab==="plan" ? ep : null);
  if(go && S.from && S.to) runPlan(); else { renderPlan(); if(ep && f==="from" && view) map.setView([ep.lat, ep.lon], Math.max(map.getZoom(), 15)); }
  redraw(); syncURL(); updateHubs(); }
function planTime(){ if(S.when==="now") return {day:todayType(), t:nowSec()}; return {day:S.day, t:S.t}; }
function runPlan(){ if(!S.from || !S.to) { renderPlan(); return; } const {day, t} = planTime();
  S.opts = planTrip(S.from, S.to, day, t); S.opt = 0; S.leg = null; S.planDay = day; renderPlan(); fitTrip(); redraw(); }
// zoom the map to one part of the chosen trip (tap the same part again to see the whole trip)
function showLeg(k){ const o = S.opts && S.opts[S.opt]; if(!o) return;
  if(S.leg === k){ S.leg = null; renderPlan(); fitTrip(); redraw(); return; }
  S.leg = k; const b = L.latLngBounds([]);
  if(k === "end"){ b.extend([S.to.lat, S.to.lon]); const last=o.legs[o.legs.length-1]; (last.pts||[]).forEach(p => b.extend(unmerc(p[0],p[1]))); }
  else { const l=o.legs[k]; for(const p of l.pts||[]) b.extend(unmerc(p[0],p[1]));
    if(l.type==="walk" && l.fromStart) b.extend([S.from.lat, S.from.lon]); if(l.type==="walk" && l.toEnd) b.extend([S.to.lat, S.to.lon]); }
  if(b.isValid()){ const phone = innerWidth <= 760;
    // as close as the map goes while keeping both ends in view, with room above each end for its label
    if(b.getNorthEast().equals(b.getSouthWest())) map.setView(b.getCenter(), 18);
    else map.fitBounds(b, {paddingTopLeft:[56, 112], paddingBottomRight:[56, phone? 56 : 64], maxZoom:19}); }
  document.querySelectorAll("[data-leg]").forEach(r => r.setAttribute("aria-pressed", String(r.dataset.leg) === String(k)));
  redraw(); }
function fitTrip(){ const o = S.opts && S.opts[S.opt]; if(!o) return; const b = L.latLngBounds([]); for(const l of o.legs) for(const p of l.pts||[]) b.extend(unmerc(p[0],p[1]));
  b.extend([S.from.lat,S.from.lon]); b.extend([S.to.lat,S.to.lon]); map.fitBounds(b.pad(.12), {maxZoom:16}); }
const WALK_ICO = `<svg viewBox="0 0 24 24"><path d="M13.6 4.6a1.6 1.6 0 1 1-3.2 0a1.6 1.6 0 1 1 3.2 0 M7.5 21l3-7.5 3.2 2.6V21 M10.5 13.5l1.4-5 3.6 3.2 2.5.4 M9.3 9.5l-2.2 3"/></svg>`;
const mins = s => Math.max(1, Math.round(s/60));
function renderPlan(){ if(S.tab!=="plan") return; const el=$("planOut"); const day = S.planDay || todayType();
  if(S.opts){ if(!S.opts.length){ el.innerHTML = `<p class="empty">No bus or walking route found in the next three hours. Try another time.</p>`; return; }
    el.innerHTML = `<div class="sec"><h3>${S.opts.length} way${S.opts.length>1?"s":""} to go <em>${S.when==="now"? "leaving now" : {weekday:"Weekday",saturday:"Saturday",sunday:"Sunday"}[S.day]+" from "+fmtT(S.t)}</em></h3></div>` +
      S.opts.map((o,k) => { const dur = mins(o.arrive - o.leave), chain = o.legs.map(l => l.type==="ride" ? chip(l.route) : `<span class="wk">${WALK_ICO}${mins((l.d ?? l.dur*WALK/60)/WALK*60)}</span>`).join("<i>›</i>");
        const r0 = o.rides[0], live = r0 && r0.live ? ` · bus ${Math.abs(r0.live.delay)<60? "on time" : r0.live.delay>0? Math.round(r0.live.delay/60)+" min late" : -Math.round(r0.live.delay/60)+" min early"}<span class="livetag">live</span>` : "";
        return `<div class="opt ${k===S.opt?"on":""}"><button data-opt="${k}" aria-expanded="${k===S.opt}"><div class="ohead"><b>${fmtT(o.leave)} – ${fmtT(o.arrive)}</b><span>${dur} min trip</span></div>${tripCD(o) && liveOK(S.planDay) ? `<span class="findbus" data-findbus="${k}" role="button" tabindex="0" aria-label="Find this bus on the map">${FINDBUS}</span>` : ""}<div class="ochain">${chain}</div>
          ${tripCD(o) ? (() => { const r0=o.rides[0], bt = r0.live ? r0.live.t : r0.dep;
            return `<div class="ocd"><span>${chip(r0.route)} bus ${cd(bt, "in")}</span></div>`; })() : ""}<div class="onote">${o.walkOnly? "Walk the whole way" : `Leave by ${fmtT(o.leave)} · ${o.rides.length>1? (o.rides.length-1)+" transfer"+(o.rides.length>2?"s":"") : "no transfers"}${live}`}</div></button>${k===S.opt ? legsHTML(o, day) : ""}</div>`; }).join("");
    return; }
  // no trip yet: buses within a 10-minute walk of the start
  if(!S.from){ el.innerHTML = `<p class="hint">Type an address, place or stop number, or tap the map.</p>`; return; }
  const near = []; D.stops.forEach((s,si) => { const d=walkCost(S.walk, s); if(d <= WALK_AREA*WALK) near.push([si,d]); });
  const rank = new Map(near.map(([si,d]) => [si,d])), {day:dd, t} = planTime();
  const list = departures(new Set(rank.keys()), dd, t, t+3600, si => rank.get(si));
  const al = liveOK(dd) ? alertsFor(new Set(list.map(g=>g.route)), new Set(rank.keys())) : [];
  el.innerHTML = `<div class="sec"><h3>Buses within a 10-minute walk <em>${near.length} stop${near.length===1?"":"s"}${liveOK(dd)? '<span class="livetag">live</span>' : ""}</em></h3>${alertHTML(al)}<div class="deps">${list.length ? depRows(list, {day:dd, rel:S.when==="now", sub:g => `${esc(D.stops[g.si].name)} · ${mins(rank.get(g.si)/WALK*60)} min walk`}) : `<p class="empty">No departures from stops within a 10-minute walk in the next hour.</p>`}</div></div>`; }
// "uphill 14 m", shown when a walk climbs or drops at least 5 m
function hillNote(l){ if(!l.st || !D.eup) return ""; const u=Math.round(l.st.up), d=Math.round(l.st.dn); const parts=[];
  if(u >= 5) parts.push(`<span class="hill up" title="Total climb on this walk">▲ ${u} m uphill</span>`); if(d >= 5) parts.push(`<span class="hill dn" title="Total descent on this walk">▼ ${d} m down</span>`);
  const su=l.st.steepUp||0, sd=l.st.steepDn||0, pc = g => Math.round(g*100) + "%";
  if(su >= .05) parts.push(`<span class="hill up ${su>=.08? "steep" : ""}" title="Steepest uphill stretch">steepest ${pc(su)} up</span>`);
  if(sd >= .05) parts.push(`<span class="hill dn ${sd>=.08? "steep" : ""}" title="Steepest downhill stretch">steepest ${pc(sd)} down</span>`);
  return parts.length ? `<div class="hills">${parts.join("")}</div>` : ""; }
const lastHere = o => { const l=o.legs[o.legs.length-1]; return l && l.here ? l.a : null; };
function legsHTML(o, day){ const rows=[];
  const lg = i => `data-leg="${i}" role="button" tabindex="0" aria-pressed="${S.leg===i}" title="Show this part on the map"`;
  let i = -1;
  const walkRow = (t, label, sub) => `<div class="leg walk" ${lg(i)}><span class="t">${t}</span><span class="rail"><i style="--c:var(--ink)"></i></span><span class="d"><b>${label}</b><div>${sub}</div></span></div>`;
  for(const l of o.legs){ i++;
    if(l.type==="walk"){ const m=mins(l.d/WALK*60), km=((l.st ? l.st.len : l.d)/1000).toFixed(1), h=hillNote(l);
      if(l.here && l.fromStart) rows.push(walkRow(fmtT(l.t0), esc(S.from.label), `Start at ${esc(D.stops[l.b].name)} (stop #${D.stops[l.b].code})`));
      else if(l.here) rows.push(walkRow(fmtT(l.t0), `Get off at ${esc(D.stops[l.a].name)}`, "You're there"));
      else if(l.fromStart) rows.push(walkRow(fmtT(l.t0), esc(S.from.label), (l.toEnd? `Walk ${m} min (${km} km) to your destination` : `Walk ${m} min to ${esc(D.stops[l.b].name)} (stop #${D.stops[l.b].code})`) + h));
      else rows.push(walkRow(fmtT(l.t0), `Get off at ${esc(D.stops[l.a].name)}`, `Walk ${m} min to your destination` + h)); }
    else if(l.type==="xfer"){ rows.push(walkRow("", "Transfer", `Walk ${mins(l.dur)} min to ${esc(D.stops[l.b].name)} (stop #${D.stops[l.b].code})` + hillNote(l))); }
    else { const R=RT(l.route), n=Math.max(1,(l.via||[]).length-1), lt = l.live ? `<br><span style="font-size:13px">${fmtT(l.live.t)}</span>` : "";
      rows.push(`<div class="leg" ${lg(i)} style="--c:${R[2]}"><span class="t">${fmtT(l.dep)}${lt}</span><span class="rail"><i></i></span><span class="d">${chip(l.route)} <b>${esc(headText(day,l.head) || R[1])}</b>${l.live? delayBadge(l.live) : ""}<div>From ${esc(D.stops[l.a].name)} (#${D.stops[l.a].code}) · ${n} stop${n>1?"s":""} · ${mins(l.arr-l.dep)} min</div>${l.stay ? `<div>At ${esc(D.stops[l.stay.si].name)} it continues as ${esc(headText(day,l.head2) || R[1])}${l.stay.wait>90 ? ` after about ${mins(l.stay.wait)} min` : ""}. Stay on, or board the next ${esc(R[0])} there.</div>` : ""}
        <details><summary>Stops on this ride</summary><ol>${(l.via||[]).map(([si,t]) => `<li>${fmtT(t)} · ${esc(D.stops[si].name)}</li>`).join("")}</ol></details></span></div>`); } }
  i = "end"; rows.push(`<div class="leg walk" ${lg("end")}><span class="t">${fmtT(o.arrive)}</span><span class="rail"><i style="--c:var(--ink);border-radius:50% 50% 50% 0"></i></span><span class="d"><b>Arrive</b><div>${esc(lastHere(o) != null ? D.stops[lastHere(o)].name : o.wB && o.wB!==S.to ? o.wB.label : S.to.label)}</div></span></div>`);
  return `<div class="legs">${rows.join("")}</div>`; }

/* ---------- ROUTES ---------- */
// every route that stops at a hub's platforms on this service day (cached per day)
const _hubR = {};
function hubRoutes(day){ return S.rhub ? hubRoutesFor(day, S.rhub) : null; }
function hubRoutesFor(day, k){ const key=day+k; if(_hubR[key]) return _hubR[key];
  const re=HUBS[k].re, I=idx(day), out=new Set();
  D.stops.forEach((st,si) => { const nm=stationOf(st.name); if(nm && re.test(nm+" ") && I.sRoutes[si]) for(const ri of I.sRoutes[si]) out.add(ri); });
  return _hubR[key]=out; }
function routeBadge(ri){ const R=RT(ri), n=liveCounts().get(ri); return `<button class="rbadge" data-route="${ri}" aria-pressed="${ri===S.route}" style="background:${R[2]};color:${routeInk(R)}${R[0].replace(/ U$/,"U").length>3? ";font-size:21px" : ""}" title="${esc(R[0]+" "+R[1])}">${esc(R[0].replace(/ U$/,"U"))}<small>${esc(R[1])}</small>${n? `<span class="nb" aria-label="${n} on the road">${n}</span>` : ""}</button>`; }
function liveCounts(){ const m=new Map(); for(const st of VS.values()){ if(!st.info) continue; const ri=D.transit.routes.indexOf(st.info.R); m.set(ri,(m.get(ri)||0)+1); } return m; }
function renderRoutes(){ if(S.tab!=="routes") return; const day=liveDay(), I=idx(day), cnt=liveCounts();
  const all = [...I.heads.keys()].sort((a,b) => { const A=RT(a)[0], B=RT(b)[0]; return (parseInt(A)||999)-(parseInt(B)||999) || A.localeCompare(B); });
  const badge = routeBadge;
  const shown = all;
  const reg = shown.filter(regular), oth = shown.filter(ri => !regular(ri) && !/charter/i.test(RT(ri)[1]));
  $("rgrid").innerHTML = reg.map(badge).join(""); $("rgrid2").innerHTML = oth.map(badge).join(""); $("otherHead").hidden = $("rgrid2").hidden = !oth.length;
  $("routeDay").textContent = ({weekday:"weekday",saturday:"Saturday",sunday:"Sunday"})[day] + " service";
  const el=$("routeOut"); showGrid();
  if(S.route==null){ el.innerHTML = ""; renderNear(); return; }
  const ri=S.route, R=RT(ri), heads=[...(I.heads.get(ri)||new Map()).entries()].sort((a,b)=>b[1]-a[1]);
  if(!heads.length){ el.innerHTML = `<div class="rhead">${chip(ri)}<h2>${esc(R[1])}</h2></div><p class="empty" style="margin-top:8px">Route ${esc(R[0])} doesn't run today.</p>`; return; }
  if(S.rdir==null || !heads.some(([h]) => h===S.rdir)) S.rdir = heads[0][0];
  const d=D.days[day], h=S.rdir, c=d.c, now=nowSec(), seqs=tripSeq(day);
  // trips this direction: start times, a representative stop sequence
  const trips=[]; d.trips.forEach((r,ti) => { if(r===ri && d.head[ti]===h){ const q=seqs.get(ti); if(q) trips.push([ti, q[0][1], q]); } }); trips.sort((a,b)=>a[1]-b[1]);
  const rep = trips.reduce((a,b) => (!a || new Set(b[2].map(x=>x[0])).size > new Set(a[2].map(x=>x[0])).size) ? b : a, null);
  const starts = trips.map(t=>t[1]), soon = starts.filter(t => t>=now-1800 && t<=now+5400), gaps=[]; for(let i=1;i<soon.length;i++) gaps.push(soon[i]-soon[i-1]); gaps.sort((a,b)=>a-b);
  const every = gaps.length ? Math.round(gaps[gaps.length>>1]/60) : null, running = starts.length && now >= starts[0]-900 && now <= starts[starts.length-1]+3600;
  // next departure per stop for this route + direction
  const next = new Map(), live = liveOK(day);
  for(let k=firstAt(c, now-900); k<c.length && c[k] < now+7200; k+=5){ const ti=c[k+4]; if(d.trips[ti]!==ri || d.head[ti]!==h) continue; const si=c[k+2];
    let t=c[k], dl=null; if(live){ const p=predict(day, ti, si, c[k]); if(p){ t=p.t; dl=p.delay; } } if(t < now-30) continue; const cur=next.get(si); if(!cur || t<cur.t) next.set(si, {t, delay:dl}); }
  // live buses: which stop each is heading to
  const busAt = new Map(); let nb=0;
  for(const st of VS.values()){ if(!st.info || st.info.ti==null || D.transit.routes.indexOf(st.info.R)!==ri || d.head[st.info.ti]!==h) continue; nb++;
    const q=seqs.get(st.info.ti)||[], dl=st.info.delay||0, nx=q.find(([si,t]) => t+dl >= now); if(nx) busAt.set(nx[0], (busAt.get(nx[0])||0)+1); }
  const stopsSeq = []; if(rep) for(const [si] of rep[2]) if(!stopsSeq.length || stopsSeq[stopsSeq.length-1]!==si) stopsSeq.push(si);
  const al = live ? alertsFor(new Set([ri]), new Set()) : [];
  el.innerHTML = `<div class="rhead">${chip(ri)}<div><h2>${esc(R[1])}</h2><div class="rlong">Route ${esc(R[0])} · ${trips.length} trips today this way</div></div><button class="ibtn" id="routeX" aria-label="Back to all routes"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    ${heads.length>1 ? `<div class="dirs" role="group" aria-label="Direction">${heads.map(([hh]) => `<button data-dir="${hh}" aria-pressed="${hh===h}">${esc(headText(day,hh) || R[1])}</button>`).join("")}</div>` : ""}
    <div class="facts"><div><small>How often</small><b>${running && every ? "Every "+every+" min" : running ? "Hourly" : "Not now"}</b></div><div><small>First · last</small><b>${starts.length? fmtT(starts[0])+" – "+fmtT(starts[starts.length-1]) : "–"}</b></div>${nb ? `<button class="roadbus" data-roadbus aria-label="Show ${nb===1? "this route's bus" : "a bus on this route"} on the map"><small>On the road</small><b>${nb} bus${nb===1?"":"es"}</b><span class="go">${FINDBUS_ICO}${nb>1 && S.roadK!=null ? `Bus ${S.roadK%nb+1} of ${nb} · next` : "Find bus"}</span></button>` : `<div><small>On the road</small><b>0 buses</b></div>`}</div>
    ${alertHTML(al)}
    <div class="sec" style="margin-top:14px"><h3>Stops <em>next bus${live? '<span class="livetag">live</span>':""}</em></h3>
    <ol class="slist${S.allStops || stopsSeq.length<=SHORT+2 ? "" : " short"}" style="--c:${R[2]}">${stopsSeq.map(si => { const s=D.stops[si], n=next.get(si);
      return `<li data-stop="${si}" class="${busAt.has(si)?"bus":""}"><i></i><span class="nm">${esc(s.name)}<small>#${esc(s.code)}</small>${busAt.has(si)? ` <span class="livetag">bus coming</span>` : ""}</span><span class="nx">${n? (n.t-now<3600? minsAway(n.t) : fmtT(n.t)) : "–"}</span></li>`; }).join("")}</ol>${stopsSeq.length>SHORT+2 ? `<button class="more" id="allStops">${S.allStops? "Show fewer stops" : `Show all ${stopsSeq.length} stops`}</button>` : ""}</div>`; }
const SHORT = 8;   // stops shown before "Show all stops"
// the route grid and nearby stops show only when no route or stop is open and nothing is typed in the search
function showGrid(){ const on = S.tab==="routes" && S.route==null; $("routeGridSec").hidden = !on; $("nearSec").hidden = !on; }
function nearStops(n){ const c = meMarker ? meMarker.getLatLng() : map.getCenter(), x=(c.lng-LON0)*KX, y=(c.lat-LAT0)*KY;
  return D.stops.map(s => [s.i, Math.hypot((s.lon-LON0)*KX-x, (s.lat-LAT0)*KY-y)]).sort((a,b)=>a[1]-b[1]).slice(0,n); }
function renderNear(){ if(S.tab!=="routes" || S.route!=null) return;
  $("nearSec").innerHTML = `<h3>${meMarker? "Stops near you" : "Stops near the map centre"}</h3><div class="near">${nearStops(4).map(([si,d]) => stopRowHTML(si, Math.round(d)+" m")).join("")}</div><p class="hint" style="margin-top:6px">Or tap any stop on the map.</p>`; }
// what was typed in the Buses search: matching routes first, then stops
function routeMatches(q){ q=q.toLowerCase().trim(); if(!q) return []; const day=liveDay(), I=idx(day);
  return [...I.heads.keys()].filter(ri => { const R=RT(ri), num=R[0].toLowerCase().replace(/\s+/g,""); return num===q.replace(/\s+/g,"") || (!/^\d{3,}$/.test(q) && (num.startsWith(q.replace(/\s+/g,"")) && /^\d{1,2}/.test(q) || R[1].toLowerCase().split(/\s+/).some(w => w.startsWith(q)))); })
    .sort((a,b) => (parseInt(RT(a)[0])||999)-(parseInt(RT(b)[0])||999)).slice(0,8); }

/* ---------- STOPS ---------- */
function renderStop(){ if(S.tab!=="stops") return; const el=$("stopOut");
  const q=$("stopQ").value.trim();
  if(S.stop==null){
    if(q){ const rm=routeMatches(q), res=searchAll(q, {places:false, addresses:false}).filter(r => r.stop!=null).slice(0,12);
      el.innerHTML = (rm.length ? `<div class="sec"><h3>Routes</h3><div class="rgrid">${rm.map(routeBadge).join("")}</div></div>` : "") +
        (res.length ? `<div class="sec" style="margin-top:12px"><h3>Stops</h3><div class="near">${res.map(r => stopRowHTML(r.stop)).join("")}</div></div>` : "") +
        (!rm.length && !res.length ? `<p class="empty">No route or stop matches “${esc(q)}”.</p>` : ""); return; }
    const near = nearStops(8);
    el.innerHTML = `<div class="sec"><h3>${meMarker? "Stops near you" : "Stops near the map centre"}</h3><div class="near">${near.map(([si,d]) => stopRowHTML(si, Math.round(d)+" m")).join("")}</div></div>`; return; }
  const si=S.stop, s=D.stops[si], day=liveDay(), I=idx(day), routes=[...I.sRoutes[si]].sort((a,b)=>(parseInt(RT(a)[0])||999)-(parseInt(RT(b)[0])||999)), t=nowSec();
  const list = departures(new Set([si]), day, t, t+5400);
  const al = liveOK(day) ? alertsFor(new Set(routes), new Set([si])) : [];
  el.innerHTML = `<div class="stoph"><div style="display:flex;justify-content:space-between;gap:8px"><div><div class="code">Stop #${esc(s.code)}</div><h2>${esc(s.name)}</h2></div><button class="ibtn" id="stopX" aria-label="Close stop"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
    <div class="rchips">${routes.map(ri => `<button data-route="${ri}" title="Route ${esc(RT(ri)[0])} ${esc(RT(ri)[1])}">${chip(ri)}</button>`).join("")}</div>
    <div class="acts"><button data-tripfrom="${si}">Trip from here</button><button data-tripto="${si}">Trip to here</button></div></div>
    ${alertHTML(al)}
    <div class="sec" style="margin-top:14px"><h3>Next buses <em>${liveOK(day)? 'next 90 min<span class="livetag">live</span>' : "next 90 min, scheduled"}</em></h3><div class="deps">${list.length ? depRows(list, {day, arrives:true, max:12, sub:g => liveOK(day) && g.items[0].t - nowSec() < 3600 ? `<span class="findbus" data-findtrip="${g.items[0].ti}" data-findstop="${si}" role="button" tabindex="0" aria-label="Find this bus on the map">${FINDBUS}</span>` : ""}) : `<p class="empty">No departures in the next 90 minutes.</p>`}</div></div>`; }
function stopRowHTML(si, dist){ const s=D.stops[si], rs=[...idx(liveDay()).sRoutes[si]].sort((a,b)=>(parseInt(RT(a)[0])||999)-(parseInt(RT(b)[0])||999));
  return `<button data-stop="${si}"><span>${esc(s.name)}<br><small>#${esc(s.code)}${dist? " · "+dist : ""}</small></span><span class="rs">${rs.slice(0,6).map(ri=>chip(ri)).join("")}</span></button>`; }
function openStop(si, {pan=true}={}){ S.bus=null; $("busOut").hidden=true; S.stop=si; $("stopQ").value=""; setTab("stops");
  if(pan){ const s=D.stops[si]; map.setView([s.lat,s.lon], Math.max(map.getZoom(), 16)); } }
function openRoute(ri, head=null){ S.bus=null; $("busOut").hidden=true; if(S.route!==ri) S.allStops=false; S.route=ri; $("stopQ").value=""; S.rdir=head; S.roadK=null; setTab("routes");
  const b=L.latLngBounds([]); for(const sh of D.shapes) if(sh.route===ri) sh.xs.forEach((x,j) => b.extend(unmerc(x, sh.ys[j]))); if(b.isValid()) map.fitBounds(b.pad(.05)); }

/* ---------- BUS ---------- */
/* ---------- "Find bus": show the live bus for a trip option's first ride ---------- */
const FINDBUS_ICO = `<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="14" rx="2.5"/><path d="M5 10h14 M8 20v-3 M16 20v-3"/></svg>`, FINDBUS = FINDBUS_ICO + "Find bus";
const busOnTrip = (day, ti) => { for(const st of VS.values()) if(st.info && st.info.day===day && st.info.ti===ti) return st.id; return null; };
function findBus(k){ const o=S.opts && S.opts[k], r=o && o.rides[0]; return r ? busOnTrip(S.planDay, r.ti) : null; }
// zoom the map so the bus and the stop are both in view
function fitBusStop(mk, si){ const ll=mk.getLatLng(); if(si==null || !D.stops[si]){ map.setView(ll, Math.max(map.getZoom(), 16)); return; }
  const s=D.stops[si], b=L.latLngBounds([ll, [s.lat, s.lon]]), phone = innerWidth <= 760;
  if(b.getNorthEast().equals(b.getSouthWest())) map.setView(ll, 17);
  else map.fitBounds(b, {paddingTopLeft:[50, 80], paddingBottomRight:[50, phone? 60 : 70], maxZoom:17}); }
// the bus card opens at the top of the panel; keep the tapped button where it was on screen
function keepPlace(el, sel, fn){ const y0=el.getBoundingClientRect().top; fn();
  const el2=document.querySelector(sel); if(el2){ const dy=el2.getBoundingClientRect().top-y0; if(Math.abs(dy)>1){ const sc=$("panel"); if(sc.scrollHeight>sc.clientHeight+1 && getComputedStyle(sc).overflowY!=="visible") sc.scrollTop+=dy; else window.scrollBy(0,dy); } } }
function notYet(el){ el.textContent="Not on the road yet"; el.classList.add("none"); clearTimeout(el._t); el._t=setTimeout(() => { el.innerHTML=FINDBUS; el.classList.remove("none"); }, 3000); }
// Stops tab: the bus on its way to this stop
function goStopBus(el){ const ti=+el.dataset.findtrip, si=+el.dataset.findstop, id=busOnTrip(liveDay(), ti), mk = id!=null && LV.markers.get(id);
  if(!mk) return notYet(el);
  keepPlace(el, `[data-findtrip="${ti}"][data-findstop="${si}"]`, () => { selectBus(id, si); fitBusStop(mk, si); }); }
// Routes tab: "On the road" shows a bus and the stop it's heading to; with several buses, each tap moves to the next one
// the stop a live bus is approaching: the timetable's guess, checked against where the bus actually is on the map
function nextStopOf(st){ if(!st || !st.info || st.info.ti==null) return null;
  const q=tripSeq(st.info.day).get(st.info.ti)||[], dl=st.info.delay||0, now=nowSec(); let k=q.findIndex(([si,t]) => t+dl >= now); if(k<0) return null;
  const mk=LV.markers.get(st.id), p = mk ? mk.getLatLng() : st.lat!=null ? {lat:st.lat, lng:st.lon} : null;
  if(p){ const dm = si => Math.hypot((D.stops[si].lon-p.lng)*KX, (D.stops[si].lat-p.lat)*KY); let bj=k, bd=Infinity;
    // the timetable can lag a late bus: take the nearest stop in a window around its guess…
    for(let j=Math.max(0,k-4); j<Math.min(q.length,k+5); j++){ const dd=dm(q[j][0]); if(dd<bd){ bd=dd; bj=j; } }
    // …then which side of it the bus is on: the stretch (stop before → it, or it → stop after) the bus sits on best
    const sd = (a,b) => Math.hypot((D.stops[a].lon-D.stops[b].lon)*KX, (D.stops[a].lat-D.stops[b].lat)*KY), off = (a,b) => dm(a)+dm(b)-sd(a,b);
    k = bd < 15 || bj+1 >= q.length ? bj : bj===0 ? (off(q[0][0], q[1][0]) < bd*.5 ? 1 : 0) : off(q[bj][0], q[bj+1][0]) < off(q[bj-1][0], q[bj][0]) ? bj+1 : bj; }
  return {si:q[k][0], t:q[k][1]+dl}; }
// Routes tab: "On the road" shows a bus and the stop it's heading to; with several buses, each tap moves to the next one
function roadBuses(){ const day=liveDay(), d=D.days[day], ri=S.route, h=S.rdir, out=[];
  for(const st of VS.values()){ if(!st.info || st.info.ti==null || D.transit.routes.indexOf(st.info.R)!==ri || d.head[st.info.ti]!==h) continue;
    const n=nextStopOf(st); out.push({id:st.id, si: n? n.si : null, t: n? n.t : Infinity}); }
  return out.sort((a,b) => a.t-b.t || String(a.id).localeCompare(String(b.id))); }
// a pulsing marker on the stop the selected bus is approaching; follows the bus as it moves
let nextMk = null, nextTimer = null;
// the two ends of the step picked in a trip's directions, each marked and labelled on the map
let stepMks = [], stepKey = "";
const platOf = si => { const m = /Platform (.+)$/.exec(D.stops[si].name); return m ? "Platform " + m[1] : ""; };
// where a trip really starts and ends: a station start or destination means the platform it uses
function tripEnds(o){ const f=o.legs[0], l=o.legs[o.legs.length-1], at = si => [D.stops[si].lat, D.stops[si].lon];
  return { from: f.here ? at(f.b) : o.wA && o.wA!==S.from ? [o.wA.lat, o.wA.lon] : [S.from.lat, S.from.lon],
           to: l.here ? at(l.a) : o.wB && o.wB!==S.to ? [o.wB.lat, o.wB.lon] : [S.to.lat, S.to.lon] }; }
function placePins(){ const o = S.tab==="plan" && S.opts && S.opts[S.opt], e = o && tripEnds(o);
  for(const k of ["from","to"]){ const ep=S[k]; if(!pins[k] || !ep) continue; pins[k].setLatLng(e && ep.stops ? e[k] : [ep.lat, ep.lon]); } }
function stepEnds(o, k){ const L_ = o.legs, E = tripEnds(o), A = {pt:E.from, text:"Start", c:"#2EAD5E", k:"#fff", pin:true}, B = {pt:E.to, text:"Destination", c:"#D9472B", k:"#fff", pin:true};
  const stop = (si, verb, ri) => { const s=D.stops[si], R = ri!=null ? RT(ri) : null, pl=platOf(si);
    return {pt:[s.lat,s.lon], text: verb + (R ? " " + R[0] : "") + (pl ? " · " + pl : ""), c: R ? R[2] : "#1C2A2D", k: R ? routeInk(R) : "#fff"}; };
  if(k==="end"){ const last=L_[L_.length-1]; if(last.here) return [stop(last.a, "Arrive", L_[L_.length-2]?.route)]; return last.type==="walk" && last.a!=null ? [stop(last.a, "Get off", L_[L_.length-2]?.route), B] : [B]; }
  if(L_[k].here) return L_[k].fromStart ? [stop(L_[k].b, "Start", L_[k+1]?.route)] : [stop(L_[k].a, "Arrive", L_[k-1]?.route)];
  const l = L_[k], next = L_[k+1], prev = L_[k-1];
  if(l.type==="ride") return [stop(l.a, "Board", l.route), stop(l.b, "Get off", l.route)];
  if(l.type==="xfer") return [stop(l.a, "Get off", prev && prev.route), stop(l.b, "Board", next && next.route)];
  return [l.fromStart ? A : stop(l.a, "Get off", prev && prev.route), l.toEnd ? B : stop(l.b, "Board", next && next.route)]; }
function updateStepMarks(){ const o = S.tab==="plan" && S.opts && S.opts[S.opt], key = o && S.leg!=null ? S.opt+"|"+S.leg+"|"+o.key : "";
  if(key===stepKey) return; stepKey = key; stepMks.forEach(m => m.remove()); stepMks = []; if(!key) return;
  for(const [i,e] of stepEnds(o, S.leg).entries()) stepMks.push(L.marker(e.pt, {interactive:false, keyboard:false, zIndexOffset: 1300 + i,
    icon: L.divIcon({className:"", iconSize:[0,0], html:`<div class="stepmk${e.pin? " atpin" : ""}" style="--c:${e.c};--k:${e.k}"><i></i><b></b><span>${esc(e.text)}</span></div>`})}).addTo(map)); }
function updateNextStop(){ const st = S.bus && VS.get(S.bus), n = st && LV.markers.get(S.bus) ? nextStopOf(st) : null;
  if(!n){ if(nextMk){ nextMk.remove(); nextMk=null; } clearInterval(nextTimer); nextTimer=null; return; }
  const s=D.stops[n.si], col=st.R[2], key=n.si+"|"+col;
  if(!nextMk) nextMk = L.marker([s.lat,s.lon], {interactive:false, keyboard:false, zIndexOffset:900}).addTo(map);
  if(nextMk._key!==key){ nextMk._key=key; nextMk.setLatLng([s.lat,s.lon]);
    nextMk.setIcon(L.divIcon({className:"", iconSize:[0,0], html:`<div class="nextstop" style="--c:${col};--k:${routeInk(st.R)}"><i></i><b></b><span>Next stop</span></div>`})); }
  if(!nextTimer) nextTimer = setInterval(updateNextStop, 2000); }
function goRoadBus(el){ const bs=roadBuses().filter(b => LV.markers.get(b.id)); if(!bs.length) return;
  const cur = bs.findIndex(b => b.id===S.bus), k = cur<0 ? 0 : (cur+1) % bs.length, b=bs[k];
  S.roadK = bs.length>1 ? k : null;
  keepPlace(el, "[data-roadbus]", () => { selectBus(b.id, b.si); renderRoutes(); fitBusStop(LV.markers.get(b.id), b.si); }); }
function goFindBus(el){ if(el.dataset.findtrip!=null) return goStopBus(el); const id=findBus(+el.dataset.findbus), mk = id!=null && LV.markers.get(id);
  if(!mk) return notYet(el);
  const k=el.dataset.findbus; keepPlace(el, `[data-findbus="${k}"]`, () => { selectBus(id); map.setView(mk.getLatLng(), Math.max(map.getZoom(), 16)); }); }
function selectBus(id, si=null){ S.bus=id; S.busStop=si; renderBus(); redraw(); }
function renderBus(){ const el=$("busOut"); const st = S.bus && VS.get(S.bus); if(!st || !st.info){ el.hidden=true; S.bus=null; return; }
  const {R, head, delay, day, ti} = st.info, ri=D.transit.routes.indexOf(R), now=nowSec(), q = ti!=null ? (tripSeq(day).get(ti)||[]) : [], dl=delay||0;
  const up=[]; for(const [si,t] of q){ if(t+dl >= now-20 && (!up.length || up[up.length-1][0]!==si)) up.push([si,t+dl]); if(up.length>=6) break; }
  el.hidden=false;
  el.innerHTML = `<button class="ibtn x" id="busX" aria-label="Close bus"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    <div class="rhead" style="grid-template-columns:auto 1fr">${chip(ri)}<div><h2 style="font-size:22px">${esc((head||R[1]).replace(/^\S+\s/,""))}</h2><div class="rlong">Bus ${esc(st.v_?.vehicle?.label || st.id)} · ${delay==null? "no live times" : Math.abs(delay)<60? "on time" : delay>0? Math.round(delay/60)+" min late" : -Math.round(delay/60)+" min early"}<span class="livetag">live</span></div></div></div>
    ${up.length? `<ol class="slist" style="--c:${R[2]};margin-top:10px">${up.map(([si,t]) => `<li data-stop="${si}"><i></i><span class="nm">${esc(D.stops[si].name)}<small>#${esc(D.stops[si].code)}</small></span><span class="nx">${minsAway(t)}</span></li>`).join("")}</ol>` : ""}
    <div class="acts"><button data-route="${ri}" data-head="${ti!=null? D.days[day].head[ti] : ""}">See route ${esc(R[0])}</button><button id="busFollow">Find bus</button></div>`; }

/* ---------- my location ---------- */
let watchId=null, wantFrom=null;
function locate(field="from"){ if(!("geolocation" in navigator)) return; wantFrom = field; $("locBtn").classList.add("on");
  if(watchId!=null){ if(meMarker) useMe(); return; }
  watchId = navigator.geolocation.watchPosition(p => { const ll=[p.coords.latitude, p.coords.longitude];
      if(!meMarker){ meCircle=L.circle(ll, {radius:p.coords.accuracy, color:"#1A73E8", weight:1, fillOpacity:.12, interactive:false}).addTo(map);
        meMarker=L.marker(ll, {icon:L.divIcon({className:"", html:'<div class="me"></div>', iconSize:[16,16], iconAnchor:[8,8]}), keyboard:false, interactive:false, zIndexOffset:1500}).addTo(map); }
      else { meMarker.setLatLng(ll); meCircle.setLatLng(ll).setRadius(p.coords.accuracy); }
      if(wantFrom){ useMe(); } },
    () => { $("locBtn").classList.remove("on"); wantFrom=null; $("locWait")?.remove(); $("planOut").insertAdjacentHTML("afterbegin", `<p class="empty">Couldn't get your location. Type a start address instead.</p>`); }, {enableHighAccuracy:true, maximumAge:10000}); }
function useMe(){ const f=wantFrom; wantFrom=null; const ll=meMarker.getLatLng(); setEnd(f, epPoint(ll.lat, ll.lng, "My location")); map.setView(ll, Math.max(map.getZoom(), 16)); }

/* ---------- URL ---------- */
function syncURL(){ const p=new URLSearchParams(); if(PREVIEW) p.set("preview","1");
  if(S.tab!=="plan") p.set("tab", S.tab);
  // start and destination are not kept in the address bar, so a reload always opens with both boxes empty
  if(S.tab==="routes" && S.route!=null) p.set("route", RT(S.route)[0]); if(S.tab==="stops" && S.stop!=null) p.set("stop", D.stops[S.stop].code);
  history.replaceState(null, "", location.pathname + (p.toString()? "?"+p : "")); }
function resolve(text){ if(!text) return null; if(HUBS[text.toLowerCase()]) return hubEP(text.toLowerCase()); const ll=text.match(/^(-?\d+\.\d+),\s*(-?\d+\.\d+)$/); if(ll) return epPoint(+ll[1], +ll[2], "Map point");
  const st=text.match(/^stop\s+(\w+)$/i); if(st){ const s=D.stops.find(x=>x.code===st[1]); return s? epStop(s.i) : null; }
  const r=searchAll(text); return r.length ? r[0].ep() : null; }

/* ---------- live (website version) ---------- */
function refreshPanel(){ if(S.tab==="plan" && !S.opts) renderPlan(); if(S.tab==="routes") renderRoutes(); if(S.tab==="stops") renderStop(); if(S.bus) renderBus(); }
let nextPoll = 0;
function startLive(){
  if(!LIVE && !PREVIEW) return;
  $("liveBody").innerHTML = ""; renderLive();
  if((LIVE && LIVE.relay) || PREVIEW){
    const every = (fn, ms, bar) => { const run = () => { fn(); if(bar) nextPoll = Date.now() + ms; }; run(); setInterval(() => { if(!document.hidden) run(); }, ms); };
    every(pollVehicles, 15000, true); every(pollTrips, 30000); every(pollAlerts, 120000);
    setInterval(refreshPanel, 30000);
    $("refresh").hidden = false;
    setInterval(() => { const left=Math.max(0, nextPoll-Date.now()); $("refreshFill").style.width = (100 - left/15000*100).toFixed(1)+"%";
      $("refreshTxt").textContent = LV.veh.length ? `${LV.veh.length} buses · update in ${Math.ceil(left/1000)} s` : LV.st.buses && LV.st.buses.state==="bad" ? `Live buses unavailable · retrying in ${Math.ceil(left/1000)} s` : `Loading buses…`; }, 250);
  } else { for(const k of ["buses","preds","alerts"]) setStatus(k, "bad", "", "Add your relay address in config.js to turn this on"); }
}

/* ---------- boot ---------- */
async function boot(){
  if(PREVIEW) $("previewTag").hidden = false;
  map = L.map("map", {zoomControl:true, minZoom:11, maxZoom:19, preferCanvas:true}).setView([43.4510,-80.4900], 16);   // opening view: downtown Kitchener at street scale
  map.attributionControl.setPrefix(false); map.attributionControl.addAttribution("Region of Waterloo Open Data · Grand River Transit · © OpenStreetMap contributors");
  try { await load(); } catch(err){ splashError(); return; }
  hideSplash(); buildPlaces();
  map.setMaxBounds(L.latLngBounds([43.33,-80.68],[43.57,-80.33]));
  base = new MapCanvas().addTo(map); legend = new Legend().addTo(map);
  const busScale = () => { const z=map.getZoom(); document.documentElement.style.setProperty("--bs", z<=12? .5 : z===13? .62 : z===14? .78 : z===15? .9 : 1); };
  map.on("zoomend", busScale); busScale();
  // controls
  for(let h=5; h<=24; h++) for(const m of [0,15,30,45]){ if(h===24 && m) break; const o=document.createElement("option"); o.value=h*3600+m*60; o.textContent=fmtT(h*3600+m*60); if(h===8&&m===0) o.selected=true; $("whenTime").appendChild(o); }
  $("whenDay").value = todayType(); S.day = todayType();
  $("whenMode").onchange = e => { S.when=e.target.value; $("whenDay").hidden = $("whenTime").hidden = S.when==="now"; $("whenMode").parentNode.classList.toggle("at", S.when!=="now"); if(S.from && S.to) runPlan(); else renderPlan(); };
  $("whenDay").onchange = e => { S.day=e.target.value; if(S.from && S.to) runPlan(); };
  $("whenTime").onchange = e => { S.t=+e.target.value; if(S.from && S.to) runPlan(); };
  $("swapBtn").onclick = () => { const a=S.from; S.from=null; setEnd("from", S.to, {go:false}); setEnd("to", a); };
  $("locBtn").onclick = () => locate("from");
  for(const b of document.querySelectorAll(".hub[data-hub]")) b.onclick = () => goHub(b.dataset.hub);
  initPull();
  $("pickBtn").onclick = () => { S.pick = S.pick==="to" ? null : "to"; if(S.pick && S.tab!=="plan") setTab("plan"); updatePickHint(); };
  $("pickX").onclick = () => { S.pick=null; updatePickHint(); };
  document.addEventListener("keydown", e => { if(e.key==="Escape" && S.pick){ S.pick=null; updatePickHint(); } });
  for(const f of ["from","to"]){ const q=$(f+"Q");
    q.addEventListener("input", () => { if(!q.value && S[f]){ S[f]=null; S.opts=null; S.opt=0; setPin(f, null); renderPlan(); redraw(); updateHubs(); } showSugg(f); });
    let justFocused=false;
    q.addEventListener("focus", () => { if(!q.value){ showSugg(f); return; } justFocused=true; q.select(); setTimeout(() => { q.setSelectionRange(0, q.value.length); justFocused=false; }, 0); });
    q.addEventListener("mouseup", e => { if(justFocused){ e.preventDefault(); justFocused=false; } });
    q.addEventListener("touchend", () => { if(document.activeElement===q && q.value && q.selectionStart===q.selectionEnd && justFocused) setTimeout(() => q.setSelectionRange(0, q.value.length), 0); });
    q.addEventListener("keydown", e => { if($("sugg").hidden) return;
      if(e.key==="ArrowDown"){ sActive=Math.min(sugg.length-1,sActive+1); showSuggSel(); e.preventDefault(); }
      else if(e.key==="ArrowUp"){ sActive=Math.max(0,sActive-1); showSuggSel(); e.preventDefault(); }
      else if(e.key==="Enter" && sActive>=0){ pickSugg(sActive); e.preventDefault(); }
      else if(e.key==="Escape") hideSugg(); });
    q.addEventListener("blur", () => setTimeout(hideSugg, 150)); }
  $("sugg").addEventListener("mousedown", e => { const li=e.target.closest("li[data-k]"); if(li){ e.preventDefault(); pickSugg(+li.dataset.k); } });
  $("tabPlan").onclick = () => setTab("plan"); $("tabBuses").onclick = () => setTab("buses");
  $("stopQ").addEventListener("input", () => { S.stop=null; S.route=null; setTab("buses"); });
  // one delegated handler for everything clickable in the panel
  $("panel").addEventListener("keydown", e => { const t=e.target.closest("[data-findbus],[data-findtrip],[data-leg]"); if(t && (e.key==="Enter" || e.key===" ")){ e.preventDefault(); e.stopPropagation(); t.dataset.findbus!=null || t.dataset.findtrip!=null ? goFindBus(t) : t.click(); } });
  $("panel").addEventListener("click", e => { const t=e.target.closest("[data-findbus],[data-findtrip],[data-roadbus],[data-leg],[data-opt],[data-route],[data-stop],[data-dir],[data-tripfrom],[data-tripto],#routeX,#stopX,#busX,#busFollow,#allStops"); if(!t) return;
    if(t.dataset.findbus!=null || t.dataset.findtrip!=null){ e.preventDefault(); goFindBus(t); return; }
    if(t.dataset.opt!=null){ const k=+t.dataset.opt; S.opt=k; S.leg=null; renderPlan(); fitTrip(); redraw(); return; }
    if(t.dataset.leg!=null){ if(e.target.closest("details")) return; showLeg(t.dataset.leg==="end" ? "end" : +t.dataset.leg); return; }
    if(t.id==="routeX"){ S.route=null; S.allStops=false; setTab("buses"); return; }
    if(t.id==="stopX"){ S.stop=null; setTab("buses"); return; }
    if(t.id==="allStops"){ S.allStops=!S.allStops; renderRoutes(); return; }
    if(t.id==="busX"){ S.bus=null; $("busOut").hidden=true; redraw(); return; }
    if(t.id==="busFollow"){ const mk=LV.markers.get(S.bus); if(mk) map.setView(mk.getLatLng(), Math.max(map.getZoom(), 16)); return; }
    if(t.dataset.dir!=null){ S.rdir=+t.dataset.dir; S.roadK=null; renderRoutes(); redraw(); return; }
    if(t.dataset.roadbus!=null){ goRoadBus(t); return; }
    if(t.dataset.tripfrom!=null){ setTab("plan"); setEnd("from", epStop(+t.dataset.tripfrom)); if(!S.to) $("toQ").focus(); return; }
    if(t.dataset.tripto!=null){ setTab("plan"); setEnd("to", epStop(+t.dataset.tripto)); if(!S.from) $("fromQ").focus(); return; }
    if(t.dataset.route!=null){ openRoute(+t.dataset.route, t.dataset.head ? +t.dataset.head : null); return; }
    if(t.dataset.stop!=null){ openStop(+t.dataset.stop); return; } });
  // map: tap a stop to open it; tap anywhere else for trip options
  renderLayerChips();
  $("layers").addEventListener("change", e => { const b=e.target.closest("[data-layer]"); if(b) setLayer(b.dataset.layer, b.checked); });
  $("layers").addEventListener("click", e => { if(!e.target.closest("#lyrBtn")) return; const m=$("lyrMenu"), open=m.hidden; m.hidden=!open; $("lyrBtn").setAttribute("aria-expanded", open); });
  map.on("click movestart", () => { const m=$("lyrMenu"); if(m && !m.hidden){ m.hidden=true; $("lyrBtn").setAttribute("aria-expanded", false); } });
  L.DomEvent.disableClickPropagation($("layers")); L.DomEvent.disableScrollPropagation($("layers"));
  // a tap on the map while a card is open just closes the card (Leaflet closes it on "preclick")
  let cardWasOpen = false;
  map.on("popupopen", () => $("map").classList.add("card-open")); map.on("popupclose", () => $("map").classList.remove("card-open"));
  map.on("preclick", () => { cardWasOpen = !!(map._popup && map.hasLayer(map._popup)); });
  map.on("click", e => { if(cardWasOpen){ cardWasOpen = false; return; } const p=map.latLngToContainerPoint(e.latlng), z=map.getZoom(); let best=-1, bd=(z>=16? 14 : 10)**2;
    const tgt = pickTarget(); if(tgt){ S.pick=null; setEnd(tgt, tapEndpoint(e.latlng, p), {view:false}); return; }
    const hitP = placeAt(p); if(hitP){ placePopup(hitP); return; }
    if(z>=14 || focus()) for(const s of D.stops){ const q=map.latLngToContainerPoint([s.lat,s.lon]), d=(q.x-p.x)**2+(q.y-p.y)**2; if(d<bd){bd=d;best=s.i;} }
    if(best>=0){ openStop(best, {pan:false}); return; }
    const ep = tapPoint(e.latlng);
    const pop = L.popup({closeButton:true, closeButtonLabel:"Close", offset:[0,-4], autoPanPaddingTopLeft:[10,60]}).setLatLng(e.latlng).setContent(`<div class="mpop"><b>${esc(ep.label)}</b><button data-m="from">Start a trip here</button><button data-m="to">Go here</button><button data-m="stops">Stops near here</button></div>`).openOn(map);
    pop.getElement().addEventListener("click", ev => { const b=ev.target.closest("[data-m]"); if(!b) return; map.closePopup();
      if(b.dataset.m==="stops"){ S.stop=null; map.panTo(e.latlng); setTab("stops"); setTimeout(renderStop, 300); return; }
      if(S.tab!=="plan") setTab("plan"); setEnd(b.dataset.m, ep); }); });
  map.on("moveend", () => { if(S.tab==="stops" && S.stop==null && !$("stopQ").value) renderStop(); renderNear(); });
  SKY.onChange(() => base.draw()); $("skyBtn").addEventListener("click", () => SKY.cycle());
  // every open starts with an empty trip: clear anything the browser put back in the boxes
  $("fromQ").value = ""; $("toQ").value = "";
  // deep links: ?from=&to=&route=&stop=&tab=
  // The home-screen app ignores from/to, so an old saved address with a trip in it can't bring that trip back.
  const P = new URLSearchParams(location.search);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const f = standalone ? null : resolve(P.get("from")), t = standalone ? null : resolve(P.get("to"));
  if(f) setEnd("from", f, {go:false, view:!t}); if(t) setEnd("to", t, {go:false});
  if(P.get("route")){ const ri=D.transit.routes.findIndex(R => R[0].toLowerCase()===P.get("route").toLowerCase()); if(ri>=0){ S.route=ri; } }
  if(P.get("stop")){ const s=D.stops.find(x=>x.code===P.get("stop")); if(s) S.stop=s.i; }
  setTab(({routes:"routes", stops:"stops", buses:"buses"})[P.get("tab")] || (S.route!=null ? "routes" : S.stop!=null ? "stops" : "plan"));
  if(S.from && S.to) runPlan(); else if(S.tab==="routes" && S.route!=null) openRoute(S.route); else if(S.tab==="stops" && S.stop!=null) openStop(S.stop);
  startLive(); setInterval(tickCD, 1000);
  // Phones often resume the page instead of reloading it (back/forward cache, or the home-screen app
  // coming back from the background). Treat those as a fresh open too: clear the trip if the page was
  // restored from cache, or if it has been out of sight for 15 minutes or more.
  const AWAY = 15*60000; let hiddenAt = null;
  const clearTrip = () => { if(!S.from && !S.to) return; setEnd("from", null, {go:false}); setEnd("to", null, {go:false}); };
  addEventListener("pageshow", e => { if(e.persisted) clearTrip(); });
  document.addEventListener("visibilitychange", () => {
    if(document.hidden) hiddenAt = Date.now();
    else { if(hiddenAt && Date.now()-hiddenAt >= AWAY) clearTrip(); hiddenAt = null; } });
}
function showSuggSel(){ document.querySelectorAll("#sugg li[data-k]").forEach((li,k) => li.setAttribute("aria-selected", k===sActive)); }
