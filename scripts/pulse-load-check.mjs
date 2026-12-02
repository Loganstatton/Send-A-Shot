// Load check for the Phase 2 pulse endpoint that every open NEXT page polls (every 7 s visible, 30 s hidden).
// Simulates N open pages for D seconds, each polling every P ms with jitter, against APP_URL, and reports
// throughput and latency. Read-only (GET only).
//
//   APP_URL=http://localhost:3000 PAGES=1000 SECONDS=30 POLL_MS=7000 node scripts/pulse-load-check.mjs
const BASE = process.env.APP_URL ?? 'http://localhost:3000';
const PAGES = Number(process.env.PAGES ?? 1000), SECONDS = Number(process.env.SECONDS ?? 30), POLL = Number(process.env.POLL_MS ?? 7000);
const ARTIST = process.env.ARTIST_ID;
const lat = []; let errors = 0;
const end = Date.now() + SECONDS * 1000;
async function page(i) {
  await new Promise((r) => setTimeout(r, Math.random() * POLL));
  while (Date.now() < end) {
    const t = performance.now();
    try {
      const r = await fetch(`${BASE}/api/next/market/pulse${ARTIST && i % 2 ? `?artist=${ARTIST}` : ''}`, { cache: 'no-store' });
      await r.json(); if (!r.ok) errors++;
    } catch { errors++; }
    lat.push(performance.now() - t);
    await new Promise((r) => setTimeout(r, POLL * (0.9 + Math.random() * 0.2)));
  }
}
await Promise.all(Array.from({ length: PAGES }, (_, i) => page(i)));
lat.sort((a, b) => a - b);
const q = (p) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))]?.toFixed(1);
console.log(JSON.stringify({ pages: PAGES, seconds: SECONDS, pollMs: POLL, requests: lat.length, perSecond: +(lat.length / SECONDS).toFixed(1), errors,
  latencyMs: { p50: q(0.5), p95: q(0.95), p99: q(0.99), max: lat.at(-1)?.toFixed(1) } }));
