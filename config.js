// KW Transit Planner. © 2026 Randy Harris. All rights reserved.
// KW Transit Planner settings
// relay: the Cloudflare Worker that passes Grand River Transit's live feeds (buses and ION) to the browser
// (endpoints /vehicles, /tripupdates, /alerts). Its code is worker/feed-proxy.js in this repo.
// It only answers pages on randyharris1999-cloud.github.io and http://localhost:8000.
window.KW_LIVE = {
  relay: "https://kw-trip-planner.randyharris1999.workers.dev"
};
