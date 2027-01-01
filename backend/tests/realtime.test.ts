import assert from 'node:assert/strict';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, it } from 'node:test';
import express from 'express';
import { io as createClient, type Socket } from 'socket.io-client';
import type { Server as SocketServer, Socket as SocketServerSocket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/database.js';
import { authenticateToken, requireAuth } from '../src/middleware/auth.js';
import { UnauthorizedError } from '../src/utils/errors.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

// These tests replace the staff lookup and never issue a real Prisma query or
// use PostgreSQL. Importing the shared database module still constructs Prisma.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://socket-test.invalid/unused';
process.env.QUEUES_ENABLED = 'false';
process.env.SERVE_FRONTEND = 'false';

const { closeSocketServer, createSocketServer } = await import('../src/realtime/socket.js');

const activeUser = { staffId: 'staff-active', companyId: 'company-one', role: 'STORE_STAFF', siteIds: ['site-one'] };
const originalStaffFindFirst = prisma.staff.findFirst;
let staffLookup: typeof prisma.staff.findFirst;

beforeEach(() => {
  staffLookup = (async (args: unknown) => {
    const query = args as { where: Record<string, unknown> };
    const where = query.where;
    if (where.id !== activeUser.staffId || where.companyId !== activeUser.companyId) return null;
    if (where.isActive !== true || where.isSystem !== false) return null;
    return {
      id: activeUser.staffId,
      companyId: activeUser.companyId,
      role: { name: activeUser.role },
      staffSites: [{ siteId: 'site-one' }],
    } as never;
  }) as typeof prisma.staff.findFirst;
  prisma.staff.findFirst = staffLookup;
});

afterEach(() => {
  prisma.staff.findFirst = originalStaffFindFirst;
});

function token(overrides: Record<string, unknown> = {}, expiresIn: jwt.SignOptions['expiresIn'] = '1h'): string {
  return jwt.sign({ companyId: activeUser.companyId, role: activeUser.role, ...overrides }, env.JWT_SECRET, {
    subject: activeUser.staffId,
    expiresIn,
  });
}

function connect(baseUrl: string, auth: Record<string, unknown>): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const client = createClient(baseUrl, { auth, forceNew: true, reconnection: false });
    client.once('connect', () => resolve(client));
    client.once('connect_error', (error) => {
      client.disconnect();
      reject(error);
    });
  });
}

function disconnect(client: Socket): Promise<void> {
  if (!client.connected) {
    client.disconnect();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onDisconnect = (): void => resolve();
    client.once('disconnect', onDisconnect);
    if (!client.connected) {
      client.off('disconnect', onDisconnect);
      resolve();
      return;
    }
    client.disconnect();
  });
}

interface SocketResources {
  httpServer: HttpServer;
  io: SocketServer;
  baseUrl: string;
  close: () => Promise<void>;
}

async function startSocketResources(
  onAuthenticatedConnection?: (socket: SocketServerSocket) => void,
): Promise<SocketResources> {
  const app = express();
  app.get('/fixture', (_request, response) => response.send('fixture-ok'));
  const httpServer = createServer(app);
  const io = createSocketServer(httpServer);
  if (onAuthenticatedConnection) io.on('connection', onAuthenticatedConnection);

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
  it('authenticates sockets and joins only rooms derived from the authenticated user', async () => {
    let roomsSeenByConnectionHandler: Set<string> | undefined;
    const resources = await startSocketResources((socket) => {
      roomsSeenByConnectionHandler = new Set(socket.rooms);
    });
    try {
      const client = await connect(resources.baseUrl, {
        token: token(),
        companyId: 'client-company',
        siteIds: ['client-site'],
        room: 'admin',
      });
      try {
        const socket = [...resources.io.sockets.sockets.values()][0]!;
        assert.deepEqual(socket.data.user, activeUser);
        assert.ok(socket.rooms.has('company:company-one'));
        assert.ok(socket.rooms.has('site:site-one'));
        assert.ok(!socket.rooms.has('company:client-company'));
        assert.ok(!socket.rooms.has('site:client-site'));
        assert.ok(!socket.rooms.has('admin'));
        assert.ok(roomsSeenByConnectionHandler?.has('company:company-one'));
        assert.ok(roomsSeenByConnectionHandler?.has('site:site-one'));
      } finally {
        await disconnect(client);
      }
    } finally {
      await resources.close();
    }
  });

  it('rejects malformed credentials and tokens whose staff lookup has no active non-system match', async () => {
    const resources = await startSocketResources();
    try {
      const expired = jwt.sign({ companyId: activeUser.companyId, role: activeUser.role }, env.JWT_SECRET, {
        subject: activeUser.staffId,
        expiresIn: -1,
      });
      const invalid = jwt.sign(
        { companyId: activeUser.companyId, role: activeUser.role },
        'wrong-secret-at-least-16-chars',
        {
          subject: activeUser.staffId,
          expiresIn: '1h',
        },
      );
      for (const auth of [{}, { token: invalid }, { token: expired }]) {
        await assert.rejects(connect(resources.baseUrl, auth));
      }
      for (const staffId of ['staff-inactive', 'staff-system', 'deleted-staff']) {
        const missingStaff = jwt.sign({ companyId: activeUser.companyId, role: activeUser.role }, env.JWT_SECRET, {
          subject: staffId,
          expiresIn: '1h',
        });
        await assert.rejects(connect(resources.baseUrl, { token: missingStaff }));
      }
      assert.equal(resources.io.sockets.sockets.size, 0);
      assert.equal(resources.io.sockets.adapter.rooms.size, 0);
    } finally {
      await resources.close();
    }
  });

  it('does not invoke authenticated connection handlers for rejected handshakes', async () => {
    let authenticatedConnections = 0;
    const resources = await startSocketResources(() => {
      authenticatedConnections += 1;
    });
    try {
      await assert.rejects(connect(resources.baseUrl, {}));
      assert.equal(authenticatedConnections, 0);
      assert.equal(resources.io.sockets.adapter.rooms.size, 0);
    } finally {
      await resources.close();
    }
  });

  it('removes a room when its join adds the socket and then rejects', async () => {
    let authenticatedConnections = 0;
    const resources = await startSocketResources(() => {
      authenticatedConnections += 1;
    });
    const adapter = resources.io.of('/').adapter;
    const addAll = adapter.addAll.bind(adapter);
    adapter.addAll = async (socketId, rooms) => {
      await addAll(socketId, rooms);
      if (rooms.has('site:site-one')) throw new Error('simulated join failure');
    };
    try {
      await assert.rejects(connect(resources.baseUrl, { token: token() }), /Unable to establish socket connection/);
      assert.equal(authenticatedConnections, 0);
      assert.equal(resources.io.sockets.adapter.rooms.size, 0);
    } finally {
      await resources.close();
    }
  });

  it('returns a distinct safe error when the staff database lookup fails', async () => {
    const resources = await startSocketResources();
    const originalLookup = prisma.staff.findFirst;
    prisma.staff.findFirst = (async () => {
      throw new Error('sensitive database details');
    }) as unknown as typeof prisma.staff.findFirst;
    try {
      await assert.rejects(connect(resources.baseUrl, { token: token() }), (error: unknown) => {
        assert.equal((error as Error).message, 'Authentication service unavailable');
        assert.ok(!(error as Error).message.includes('sensitive'));
        return true;
      });
      assert.equal(resources.io.sockets.sockets.size, 0);
      assert.equal(resources.io.sockets.adapter.rooms.size, 0);
    } finally {
      prisma.staff.findFirst = originalLookup;
      await resources.close();
    }
  });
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

describe('shared authentication', () => {
  it('passes active/non-system/company predicates to Prisma and rejects when those predicates find no account', async () => {
    const calls: unknown[] = [];
    const originalLookup = prisma.staff.findFirst;
    prisma.staff.findFirst = (async (args: unknown) => {
      calls.push(args);
      const where = (args as { where: Record<string, unknown> }).where;
      assert.equal(where.isActive, true);
      assert.equal(where.isSystem, false);
      assert.equal(where.companyId, activeUser.companyId);
      if (where.id !== activeUser.staffId) return null;
      return {
        id: activeUser.staffId,
        companyId: activeUser.companyId,
        role: { name: activeUser.role },
        staffSites: [{ siteId: 'site-one' }],
      } as never;
    }) as typeof prisma.staff.findFirst;
    try {
      assert.deepEqual(await authenticateToken(token()), activeUser);
      assert.equal(calls.length, 1);
      for (const staffId of ['staff-inactive', 'staff-system', 'deleted-staff']) {
        const accountToken = jwt.sign({ companyId: activeUser.companyId, role: activeUser.role }, env.JWT_SECRET, {
          subject: staffId,
          expiresIn: '1h',
        });
        await assert.rejects(authenticateToken(accountToken), UnauthorizedError);
      }
    } finally {
      prisma.staff.findFirst = originalLookup;
    }
  });

  it('returns the generic 500 response through an Express route when staff lookup fails', async () => {
    const originalLookup = prisma.staff.findFirst;
    const infrastructureError = new Error('private database detail');
    prisma.staff.findFirst = (async () => {
      throw infrastructureError;
    }) as unknown as typeof prisma.staff.findFirst;
    try {
      const app = express();
      app.get('/protected', requireAuth, (_req, res) => res.status(200).send('ok'));
      app.use((error: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
        errorHandler(error, req, res, next);
      });
      const httpServer = await new Promise<HttpServer>((resolve) => {
        const server = app.listen(0, () => resolve(server));
      });
      try {
        const { port } = httpServer.address() as AddressInfo;
        const response = await fetch(`http://127.0.0.1:${port}/protected`, {
          headers: { Authorization: `Bearer ${token()}` },
        });
        assert.equal(response.status, 500);
        const body = await response.json();
        assert.deepEqual(body, {
          success: false,
          error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
        });
        assert.ok(!JSON.stringify(body).includes('private database detail'));
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    } finally {
      prisma.staff.findFirst = originalLookup;
    }
  });
});
