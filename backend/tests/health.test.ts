import './helpers/setupEnv.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { request, startServer, type TestServer } from './helpers/testApp.js';

let server: TestServer;

before(async () => {
  server = await startServer();
});
after(() => server.close());

describe('health endpoints', () => {
  it('GET /api/health – API liveness with version info', async () => {
    const res = await request(server.baseUrl, '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.status, 'up');
    assert.equal(res.body.data.service, 'stockroom-api');
    assert.equal(typeof res.body.data.version, 'string');
  });

  it('GET /api/health/db – real PostgreSQL round trip through Prisma', async () => {
    const res = await request(server.baseUrl, '/api/health/db');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.status, 'up');
    assert.equal(res.body.data.database, 'stockroom_test');
    assert.match(res.body.data.serverVersion, /^\d+/);
  });

  it('GET /api/health/redis – Redis PING', async () => {
    const res = await request(server.baseUrl, '/api/health/redis');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.status, 'up');
  });

  it('GET /api/health/queues – reports "disabled" when QUEUES_ENABLED=false', async () => {
    const res = await request(server.baseUrl, '/api/health/queues');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, 'disabled');
  });

  it('GET /api/health/ready – ready when every enabled dependency is up', async () => {
    const res = await request(server.baseUrl, '/api/health/ready');
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.status, 'ready');
    assert.equal(res.body.data.checks.database.status, 'up');
    assert.equal(res.body.data.checks.redis.status, 'up');
  });
});

describe('API conventions', () => {
  it('GET /api/v1 – API index', async () => {
    const res = await request(server.baseUrl, '/api/v1');
    assert.equal(res.status, 200);
    assert.equal(res.body.data.apiVersion, 'v1');
  });

  it('unknown API routes return the standard JSON error envelope', async () => {
    const res = await request(server.baseUrl, '/api/v1/does-not-exist?x=1');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, {
      success: false,
      error: { code: 'ROUTE_NOT_FOUND', message: 'Route GET /api/v1/does-not-exist not found' },
    });
  });

  it('malformed JSON bodies return 400 INVALID_JSON', async () => {
    const res = await request(server.baseUrl, '/api/v1', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'INVALID_JSON');
  });

  it('sets security headers and a request id', async () => {
    const res = await request(server.baseUrl, '/api/health');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.ok(res.headers.get('x-request-id'));
  });
});

describe('CORS', () => {
  it('allows the configured frontend origin', async () => {
    const res = await request(server.baseUrl, '/api/health', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  });

  it('does not allow other origins', async () => {
    const res = await request(server.baseUrl, '/api/health', {
      method: 'OPTIONS',
      headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });
});
