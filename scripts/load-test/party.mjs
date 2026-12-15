#!/usr/bin/env node
// Launch-party load test: N visitors on one shared IP (venue Wi-Fi) open the
// homepage and enter the same exhibition at the same moment.
//
// Run from ONE machine: every simulated visitor then shares that machine's IP,
// exactly like guests behind the venue's router, so the per-IP rate limits
// (RATE_LIMIT_MAX, FILES_RATE_LIMIT_MAX) are hit the way they would be there.
//
// Read-only: only GET requests, no login, no socket connection, no view
// events — it doesn't write anything into production data or analytics.
//
// Usage (Node 18+, no dependencies):
//   node scripts/load-test/party.mjs --api https://api.example.com
//   node scripts/load-test/party.mjs --api https://api.example.com --visitors 40 --exhibition <id> --ramp 5
//
// See README.md next to this file for what the output means.

const args = parseArgs(process.argv.slice(2));
const API = (args.api ?? process.env.API_URL ?? '').replace(/\/+$/, '');
const VISITORS = int(args.visitors, 40);
const RAMP_SECONDS = Number(args.ramp ?? 0);
// Parallel downloads per visitor — roughly what a browser opens per host.
const PER_VISITOR_CONCURRENCY = int(args.concurrency, 6);
const TIMEOUT_MS = int(args.timeout, 60) * 1000;

if (!API || args.help) {
  console.log(
    'Usage: node scripts/load-test/party.mjs --api <API base URL> [--visitors 40] [--exhibition <id>] [--ramp 0] [--concurrency 6] [--timeout 60]',
  );
  process.exit(args.help ? 0 : 1);
}

const apiOrigin = new URL(API).origin;

/** @type {{category: string, status: number, ms: number, bytes: number}[]} */
const results = [];

async function request(category, url, visit) {
  const started = performance.now();
  let status = 0;
  let bytes = 0;
  let body = null;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'vea-load-test' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    const buf = await res.arrayBuffer();
    bytes = buf.byteLength;
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
      body = JSON.parse(Buffer.from(buf).toString('utf8'));
    }
  } catch {
    status = 0; // network error / timeout
  }
  results.push({ category, status, ms: performance.now() - started, bytes });
  if (visit && (status < 200 || status >= 300)) visit.failed += 1;
  return body;
}

async function pool(items, limit, fn) {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) await fn(items[next++]);
    },
  );
  await Promise.all(workers);
}

// Same URL the browser would hit, or null if it isn't served by the API
// (e.g. default furniture GLBs shipped with the frontend — not rate-limited here).
function apiUrl(url) {
  if (!url) return null;
  try {
    const resolved = new URL(url, API + '/');
    return resolved.origin === apiOrigin ? resolved.href : null;
  } catch {
    return null;
  }
}

// --- Discover what a visitor will load (one extra pass, not counted) -------

console.log(`API: ${API}`);
const list = await fetchJson(`${API}/exhibitions`);
if (!Array.isArray(list) || list.length === 0) {
  console.error(
    'GET /exhibitions returned no published exhibitions — nothing to test.',
  );
  process.exit(1);
}
const targetId = args.exhibition ?? list[0].id;
if (!list.some((e) => e.id === targetId)) {
  console.error(
    `Exhibition ${targetId} is not in the public list (published?).`,
  );
  process.exit(1);
}
const target = await fetchJson(`${API}/exhibitions/${targetId}`);
const organizationId = target?.exhibitionTemplate?.organizationId ?? null;
const usedFurnitureIds = new Set(
  (target?.exhibitionTemplate?.roomShape?.furniture ?? []).map(
    (f) => f.furnitureId,
  ),
);
const artworkImages = (target?.artworkLinks ?? [])
  .map((l) => apiUrl(l.artwork?.imageUrl))
  .filter(Boolean);
console.log(
  `Exhibitions on the homepage: ${list.length}; entering "${target?.title ?? targetId}" — ${artworkImages.length} artwork image(s) via the API.`,
);
console.log(
  `${VISITORS} visitor(s), ${RAMP_SECONDS ? `spread over ${RAMP_SECONDS}s` : 'all at once'}, ${PER_VISITOR_CONCURRENCY} parallel downloads each.\n`,
);

// --- One visitor: homepage, then the exhibition ----------------------------

async function visitor(index) {
  if (RAMP_SECONDS > 0) await sleep((RAMP_SECONDS * 1000 * index) / VISITORS);
  const started = performance.now();
  const visit = { failed: 0 };

  // Homepage: the list + one detail request per card (ExhibitionSelectCard)
  // + each card's cover image.
  const exhibitions =
    (await request('api: GET /exhibitions', `${API}/exhibitions`, visit)) ?? [];
  const details = [];
  await pool(exhibitions, PER_VISITOR_CONCURRENCY, async (e) => {
    const d = await request(
      'api: GET /exhibitions/:id',
      `${API}/exhibitions/${e.id}`,
      visit,
    );
    if (d) details.push(d);
  });
  const covers = details
    .map((d) => {
      const links = d.artworkLinks ?? [];
      const cover =
        links.find((l) => l.artworkId === d.coverArtworkId) ?? links[0];
      return apiUrl(cover?.artwork?.imageUrl);
    })
    .filter(Boolean);
  await pool(covers, PER_VISITOR_CONCURRENCY, (url) =>
    request('files: cover image', url, visit),
  );

  // Entering the exhibition: its detail is already cached from the homepage
  // card (same query key), so only the furniture catalogue + every image/model.
  const downloads = [
    ...artworkImages.map((url) => ['files: artwork image', url]),
  ];
  if (organizationId) {
    const assets =
      (await request(
        'api: GET /furniture-assets/by-organization/:id',
        `${API}/furniture-assets/by-organization/${organizationId}`,
        visit,
      )) ?? [];
    for (const asset of assets) {
      if (!usedFurnitureIds.has(asset.id)) continue;
      const url = apiUrl(asset.modelUrl);
      if (url) downloads.push(['files: furniture model', url]);
    }
  }
  await pool(downloads, PER_VISITOR_CONCURRENCY, ([category, url]) =>
    request(category, url, visit),
  );

  return { ms: performance.now() - started, failed: visit.failed };
}

const wallStart = performance.now();
const visits = await Promise.all(
  Array.from({ length: VISITORS }, (_, i) => visitor(i)),
);
const wallMs = performance.now() - wallStart;

// --- Report -----------------------------------------------------------------

const byCategory = new Map();
for (const r of results) {
  if (!byCategory.has(r.category)) byCategory.set(r.category, []);
  byCategory.get(r.category).push(r);
}
console.log('Requests by type:');
for (const [category, rows] of byCategory) {
  const statuses = {};
  for (const r of rows)
    statuses[r.status || 'error'] = (statuses[r.status || 'error'] ?? 0) + 1;
  const times = rows.map((r) => r.ms);
  console.log(
    `  ${category.padEnd(48)} ${String(rows.length).padStart(5)}  ` +
      `p50 ${fmtMs(percentile(times, 50))}  p95 ${fmtMs(percentile(times, 95))}  max ${fmtMs(Math.max(...times))}  ` +
      Object.entries(statuses)
        .map(([s, n]) => `${s}×${n}`)
        .join(' '),
  );
}

const total = results.length;
const tooMany = results.filter((r) => r.status === 429).length;
const otherFailures = results.filter(
  (r) => r.status !== 429 && (r.status < 200 || r.status >= 300),
).length;
const bytes = results.reduce((sum, r) => sum + r.bytes, 0);
const visitorTimes = visits.map((v) => v.ms);
const unhappy = visits.filter((v) => v.failed > 0).length;

console.log(
  `\nTotal: ${total} requests, ${(bytes / 1e6).toFixed(1)} MB in ${(wallMs / 1000).toFixed(1)}s`,
);
console.log(
  `Per visitor, homepage → exhibition fully loaded: p50 ${fmtMs(percentile(visitorTimes, 50))}, p95 ${fmtMs(percentile(visitorTimes, 95))}, max ${fmtMs(Math.max(...visitorTimes))}`,
);
console.log(
  `429 (rate limited): ${tooMany}   other failures: ${otherFailures}`,
);
console.log(
  `Visitors with at least one failed request: ${unhappy} / ${VISITORS}`,
);
if (tooMany > 0) {
  console.log(
    '\n→ Rate limit hit: raise RATE_LIMIT_MAX (api: rows) and/or FILES_RATE_LIMIT_MAX (files: rows) in the server .env, restart, run again.' +
      '\n  Note: the limits are per minute — wait a minute before re-running, or the previous run still counts.',
  );
}
process.exit(tooMany + otherFailures > 0 ? 1 : 0);

// --- helpers ------------------------------------------------------------------

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'vea-load-test' } });
  if (!res.ok) {
    console.error(`${url} → ${res.status}`);
    process.exit(1);
  }
  return res.json();
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const value =
      argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    out[key] = value;
  }
  return out;
}

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[
    Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  ];
}

function fmtMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
