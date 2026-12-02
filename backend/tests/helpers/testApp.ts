import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/database.js';
import { disconnectRedis } from '../../src/config/redis.js';
import { closeQueues } from '../../src/queues/connection.js';

export interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

/** Starts the real Express app on a random port. */
export async function startServer(): Promise<TestServer> {
  const app = createApp();
  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await Promise.allSettled([closeQueues(), disconnectRedis(), prisma.$disconnect()]);
    },
  };
}

export interface ApiResponse {
  status: number;
  headers: Headers;
  body: any;
  text: string;
}

export async function request(
  baseUrl: string,
  path: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
): Promise<ApiResponse> {
  const response = await fetch(`${baseUrl}${path}`, init);
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  return { status: response.status, headers: response.headers, body, text };
}
