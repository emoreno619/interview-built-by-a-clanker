import { z } from "zod";

export const registerSchema = z.object({
  username: z.string().trim().min(3).max(30),
  email: z.string().email(),
  password: z.string().min(6),
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.union([
  z.object({ identifier: z.string().trim().min(1), password: z.string().min(1) }),
  z.object({ email: z.string().email(), password: z.string().min(1) })
    .transform(({ email, password }) => ({ identifier: email, password })),
]);

export type LoginInput = z.input<typeof loginSchema>;

export const userSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string().email(),
});

export type User = z.infer<typeof userSchema>;

export interface AuthResponse {
  token: string;
  user: User;
}
