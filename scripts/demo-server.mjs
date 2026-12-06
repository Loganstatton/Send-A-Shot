// A private copy of NEXT with made-up demo data, for trying the app without touching production: the iPhone
// simulator test (.github/workflows/ios-simulator.yml) points the app at it. Starts the production build on PORT
// (default 3000), fills a fresh schema in DATABASE_URL (default: the local `npm run db:dev` database) with
// scripts/demo-seed.mjs, writes what it made to DEMO_INFO (default demo-info.json: ids and the demo sign-in), and
// keeps serving until stopped. Usage: npm run db:dev && npm run build && node scripts/demo-server.mjs
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { seedDemo } from './demo-seed.mjs';

const require = createRequire(import.meta.url);
const { Client } = require('pg');
const { ROOT, DEV_DB } = require('../e2e/env');   // also turns off the new-account trading limit for the demo

const PORT = Number(process.env.PORT || 3000);
const BASE = `http://localhost:${PORT}`;
const DB = process.env.DATABASE_URL || DEV_DB;
const SCHEMA = process.env.DATABASE_SCHEMA || `demo_${Date.now()}`;
const INFO = process.env.DEMO_INFO || 'demo-info.json';
const PW = 'demo-pass-2026';

const db = new Client({ connectionString: DB });
await db.connect();
const sql = async (q, p = []) => { await db.query(`SET search_path=${SCHEMA}`); return (await db.query(q, p)).rows; };
const server = spawn('npx', ['next', 'start', '-p', String(PORT), '-H', '0.0.0.0'], {
  cwd: ROOT, stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: DB, DATABASE_SCHEMA: SCHEMA, ADMIN_EMAILS: 'founder@example.com', APP_URL: BASE, NODE_ENV: 'production' },
});
process.on('SIGTERM', () => { server.kill('SIGTERM'); process.exit(0); });
for (let i = 0; i < 120; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 500)); }
const demo = await seedDemo({ BASE, sql, PW });
const info = {
  base: BASE, schema: SCHEMA,
  signIn: { email: 'player0@example.com', password: PW, name: demo.maya.name, id: demo.maya.id },
  artistIds: demo.artistIds,
  revealArtist: { id: demo.artistIds[2], name: 'Rue Delgado' },
};
writeFileSync(INFO, JSON.stringify(info, null, 2));
console.log(`[demo-server] ready on ${BASE} — ${INFO} written`);
await db.end();
