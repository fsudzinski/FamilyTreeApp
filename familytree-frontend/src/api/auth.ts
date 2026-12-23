import { api } from "./api";

export type RegisterRequest = {
  email: string;
  password: string;
  /** Token from the invite link, or the one-time setup code for the first account. */
  inviteToken: string;
};

export type LoginRequest = {
  email: string;
  password: string;
};

export async function register(data: RegisterRequest) {
  const res = await api.post("/auth/register", data);
  return res.data;
}

export async function login(data: LoginRequest) {
  const res = await api.post("/auth/login", data);
  return res.data;
}

export async function checkInvite(token: string) {
  const res = await api.post<{ valid: boolean }>("/auth/check-invite", { token });
  return res.data.valid;
}
