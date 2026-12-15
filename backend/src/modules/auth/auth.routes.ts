import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { UnauthorizedError } from '../../utils/errors.js';
import { verifyPassword } from '../../utils/password.js';
import { sendSuccess } from '../../utils/response.js';
import { loginSchema } from './auth.schemas.js';

export const authRouter = Router();

authRouter.post('/login', async (req, res) => {
  const input = loginSchema.parse(req.body);

  const staff = await prisma.staff.findFirst({
    where: { email: input.email, isActive: true, isSystem: false },
    select: {
      id: true,
      companyId: true,
      name: true,
      email: true,
      passwordHash: true,
      role: { select: { name: true } },
      staffSites: { select: { siteId: true } },
    },
  });

  if (!staff || !verifyPassword(input.password, staff.passwordHash)) {
    throw new UnauthorizedError('Invalid email or password');
  }

  const siteIds = staff.staffSites.map((s) => s.siteId);
  const token = jwt.sign({ companyId: staff.companyId, role: staff.role.name }, env.JWT_SECRET, {
    subject: staff.id,
    expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });

  sendSuccess(res, {
    token,
    user: {
      id: staff.id,
      companyId: staff.companyId,
      name: staff.name,
      email: staff.email,
      role: staff.role.name,
      siteIds,
    },
  });
});
