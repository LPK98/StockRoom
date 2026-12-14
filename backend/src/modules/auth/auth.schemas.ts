import { z } from 'zod';

export const loginSchema = z
  .object({
    email: z.email('Valid email is required').transform((v) => v.trim().toLowerCase()),
    password: z.string().min(1, 'Password is required'),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
