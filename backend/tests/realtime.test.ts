import assert from 'node:assert/strict';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import express from 'express';
import type { Server as SocketServer } from 'socket.io';

// Socket.io configuration validates DATABASE_URL at import time, but these
// tests never use Prisma, PostgreSQL, Redis, or any database-backed route.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://socket-test.invalid/unused';
process.env.QUEUES_ENABLED = 'false';
process.env.SERVE_FRONTEND = 'false';

const { closeSocketServer, createSocketServer } = await import('../src/realtime/socket.js');

interface SocketResources {
  httpServer: HttpServer;
  io: SocketServer;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startSocketResources(): Promise<SocketResources> {
  const app = express();
  app.get('/fixture', (_request, response) => response.send('fixture-ok'));
  const httpServer = createServer(app);
  const io = createSocketServer(httpServer);

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    httpServer.once('error', onError);
    httpServer.listen(0, () => {
      httpServer.off('error', onError);
      resolve();
    });
  });

  const { port } = httpServer.address() as AddressInfo;

  return {
    httpServer,
    io,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => closeSocketServer(io),
  };
}

describe('Socket.io server foundation', () => {
  it('attaches to the existing HTTP server without changing the Express app', async () => {
    const resources = await startSocketResources();
    try {
      assert.equal(resources.io.httpServer, resources.httpServer);
      assert.equal(typeof resources.httpServer.listeners('request')[0], 'function');
      const response = await fetch(`${resources.baseUrl}/fixture`);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), 'fixture-ok');
    } finally {
      await resources.close();
    }
  });

  it('closes Socket.io and the HTTP server cleanly during shutdown', async () => {
    const resources = await startSocketResources();

    await assert.doesNotReject(() => resources.close());
    assert.equal(resources.httpServer.listening, false);
  });
});
