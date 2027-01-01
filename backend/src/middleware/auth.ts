import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export const RoleNames = {
  ADMIN: 'ADMIN',
  WAREHOUSE_MANAGER: 'WAREHOUSE_MANAGER',
  PHARMACIST: 'PHARMACIST',
  STORE_MANAGER: 'STORE_MANAGER',
  STORE_STAFF: 'STORE_STAFF',
  VIEWER: 'VIEWER',
} as const;

export interface AuthenticatedUser {
  staffId: string;
  companyId: string;
  role: string;
  siteIds: string[];
}

export interface JwtClaims {
  sub: string;
  companyId: string;
  role: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

/** Verifies the existing JWT and resolves its current, active staff identity (BRD R4). */
export async function authenticateToken(token: string): Promise<AuthenticatedUser> {
  let claims: JwtClaims;
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      typeof (decoded as Record<string, unknown>).companyId !== 'string' ||
      typeof (decoded as Record<string, unknown>).role !== 'string'
    ) {
      throw new UnauthorizedError('Invalid authentication token');
    }
    claims = {
      sub: decoded.sub,
      companyId: (decoded as Record<string, unknown>).companyId as string,
      role: (decoded as Record<string, unknown>).role as string,
    };
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      throw error;
    }
    throw new UnauthorizedError('Invalid or expired authentication token');
  }

  const staff = await prisma.staff.findFirst({
    where: { id: claims.sub, companyId: claims.companyId, isActive: true, isSystem: false },
    select: {
      id: true,
      companyId: true,
      role: { select: { name: true } },
      staffSites: { select: { siteId: true } },
    },
  });

  if (!staff) {
    throw new UnauthorizedError('User account is inactive or no longer exists');
  }

  return {
    staffId: staff.id,
    companyId: staff.companyId,
    role: staff.role.name,
    siteIds: staff.staffSites.map((s) => s.siteId),
  };
}

/** Verifies the Bearer JWT and ensures the staff account is still active (BRD R4). */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid Authorization header');
  }

  req.user = await authenticateToken(header.slice('Bearer '.length).trim());
  next();
}

export function requireUser(req: Request): AuthenticatedUser {
  if (!req.user) {
    throw new UnauthorizedError();
  }
  return req.user;
}

export function requireRole(user: AuthenticatedUser, allowedRoles: readonly string[], message?: string): void {
  if (!allowedRoles.includes(user.role)) {
    throw new ForbiddenError(message ?? 'You do not have permission to perform this action');
  }
}

/** BRD R2: users see stock at all sites in their company, but can act only at their own sites. */
export function requireSiteAccess(user: AuthenticatedUser, siteId: string): void {
  if (user.role === RoleNames.ADMIN) {
    return;
  }
  if (!user.siteIds.includes(siteId)) {
    throw new ForbiddenError('You are not assigned to act at this site');
  }
}
