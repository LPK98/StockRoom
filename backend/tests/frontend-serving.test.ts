// Simulates the Render setup: the API also serves the built React app.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const distDir = mkdtempSync(path.join(tmpdir(), 'stockroom-dist-'));
mkdirSync(path.join(distDir, 'assets'));
writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><title>StockRoom</title><div id="root"></div>');
writeFileSync(path.join(distDir, 'assets', 'app-abc123.js'), 'console.log("app")');
process.env.SERVE_FRONTEND = 'true';
process.env.FRONTEND_DIST_DIR = distDir;

// App modules read env at import time, so load them only after setting it above.
await import('./helpers/setupEnv.js');
const { request, startServer } = await import('./helpers/testApp.js');

let server: Awaited<ReturnType<typeof startServer>>;

before(async () => {
  server = await startServer();
});
after(async () => {
  await server.close();
  rmSync(distDir, { recursive: true, force: true });
});

describe('serving the frontend build (SERVE_FRONTEND=true)', () => {
  it('serves index.html at /', async () => {
    const res = await request(server.baseUrl, '/');
    assert.equal(res.status, 200);
    assert.match(res.text, /<title>StockRoom<\/title>/);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
  });

  it('falls back to index.html for client-side routes', async () => {
    const res = await request(server.baseUrl, '/some/client/route');
    assert.equal(res.status, 200);
    assert.match(res.text, /<div id="root">/);
  });

  it('serves hashed assets with long-lived caching', async () => {
    const res = await request(server.baseUrl, '/assets/app-abc123.js');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') ?? '', /immutable/);
  });

  it('keeps API 404s as JSON (never the SPA page)', async () => {
    const res = await request(server.baseUrl, '/api/unknown');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'ROUTE_NOT_FOUND');
  });

  it('API still works alongside the frontend', async () => {
    const res = await request(server.baseUrl, '/api/health/db');
    assert.equal(res.status, 200, res.text);
  });
});
