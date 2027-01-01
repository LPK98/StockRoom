import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { corsOrigins } from '../config/env.js';
import { authenticateToken, type AuthenticatedUser } from '../middleware/auth.js';
import { UnauthorizedError } from '../utils/errors.js';

export interface SocketData {
  user?: AuthenticatedUser;
}

export type AuthenticatedSocketServer = Server<
  Record<string, never>,
  Record<string, never>,
  Record<string, never>,
  SocketData
>;

export interface StockUpdateEvent {
  movementId: string;
  companyId: string;
  siteId: string;
  itemId: string;
  itemVariantId: string;
  batchId: string | null;
  movementType: string;
  quantity: number;
  createdAt: string;
}

let activeSocketServer: AuthenticatedSocketServer | undefined;

export function createSocketServer(httpServer: HttpServer): AuthenticatedSocketServer {
  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigins,
      credentials: false,
    },
  });

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string' || token.trim().length === 0) {
      next(new Error('Missing or invalid authentication token'));
      return;
    }

    let user: AuthenticatedUser;
    try {
      user = await authenticateToken(token);
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        next(new Error('Invalid or expired authentication token'));
      } else {
        next(new Error('Authentication service unavailable'));
      }
      return;
    }

    const joinedRooms: string[] = [];
    try {
      const companyRoom = `company:${user.companyId}`;
      joinedRooms.push(companyRoom);
      await socket.join(companyRoom);

      for (const siteId of user.siteIds) {
        const siteRoom = `site:${siteId}`;
        joinedRooms.push(siteRoom);
        await socket.join(siteRoom);
      }

      socket.data.user = user;
      next();
    } catch {
      await Promise.allSettled(joinedRooms.map((room) => socket.leave(room)));
      next(new Error('Unable to establish socket connection'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    if (!user) {
      socket.disconnect(true);
      return;
    }
  });

  activeSocketServer = io;
  return io;
}

/** Publish a committed ledger entry to authenticated sockets in its company. */
export function publishStockUpdate(event: StockUpdateEvent): void {
  activeSocketServer?.to(`company:${event.companyId}`).emit('stock:update', event);
}

export interface StockMovementEventSource {
  id: string;
  companyId: string;
  siteId: string;
  itemId: string;
  itemVariantId: string;
  batchId: string | null;
  movementType: string;
  quantity: unknown;
  createdAt: Date;
}

/** Convert committed Prisma movement rows to the stable wire payload. */
export function publishStockMovements(movements: readonly StockMovementEventSource[]): void {
  for (const movement of movements) {
    publishStockUpdate({
      movementId: movement.id,
      companyId: movement.companyId,
      siteId: movement.siteId,
      itemId: movement.itemId,
      itemVariantId: movement.itemVariantId,
      batchId: movement.batchId,
      movementType: movement.movementType,
      quantity: Number(movement.quantity),
      createdAt: movement.createdAt.toISOString(),
    });
  }
}

export function closeSocketServer(io: AuthenticatedSocketServer): Promise<void> {
  return new Promise((resolve, reject) => {
    io.close((error) => {
      if (activeSocketServer === io) {
        activeSocketServer = undefined;
      }
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}
