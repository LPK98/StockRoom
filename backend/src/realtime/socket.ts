import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { corsOrigins } from '../config/env.js';

/**
 * Authentication is intentionally not configured yet. Keeping the rejection
 * at the Socket.io connection boundary prevents unauthenticated clients from
 * becoming a future source of room membership or business events.
 */
export const SOCKET_AUTH_NOT_CONFIGURED = 'Socket authentication is not configured';

export function createSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigins,
      credentials: false,
    },
  });

  io.use((_socket, next) => {
    next(new Error(SOCKET_AUTH_NOT_CONFIGURED));
  });

  return io;
}

export function closeSocketServer(io: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    io.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}
