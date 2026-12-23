import { api } from "./api";

export type Invite = {
  id: string;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  usedByEmail: string | null;
};

export type CreatedInvite = Invite & {
  /** Only returned once, when the invite is created. */
  token: string;
};

export async function getInvites() {
  const response = await api.get<Invite[]>("/invites");
  return response.data;
}

export async function createInvite() {
  const response = await api.post<CreatedInvite>("/invites");
  return response.data;
}

export async function revokeInvite(inviteId: string) {
  await api.delete(`/invites/${inviteId}`);
}

export function inviteLink(token: string) {
  return `${window.location.origin}/register?invite=${encodeURIComponent(token)}`;
}
