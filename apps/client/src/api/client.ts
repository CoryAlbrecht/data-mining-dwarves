import type {
  LeaderboardEntry,
  LeaderboardSubmission,
  LevelDef,
  PurchaseRequest,
  PurchaseResponse,
  StoreItem,
} from '@dmd/shared';
import { minePath } from '@dmd/shared';
import { MineIdMismatchError } from './errors.ts';

/**
 * Fetch `/api<path>` as JSON. A response whose status is in `passThrough` reaches the caller as
 * its body (the purchase endpoint's typed 4xx errors); any other failure throws. A 409 means this
 * build and the server disagree on the Mine identity: it throws a `MineIdMismatchError`.
 */
async function request<T>(path: string, init?: RequestInit, passThrough: readonly number[] = [402, 404]): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });
  if (res.status === 409) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new MineIdMismatchError(body?.error ?? 'Mine identity mismatch');
  }
  if (!res.ok && !passThrough.includes(res.status)) {
    throw new Error(`${init?.method ?? 'GET'} ${path} failed: ${res.status}`);
  }
  return (await res.json()) as T;
}

/** Fetch the Mine at `depth`, under this build's Mine identity. Every failure throws. */
const level = (depth: number) => request<LevelDef>(minePath(depth), undefined, []);

export const api = {
  level,
  leaderboard: (limit = 20) => request<LeaderboardEntry[]>(`/leaderboard?limit=${limit}`),
  submitScore: (s: LeaderboardSubmission) =>
    request<LeaderboardEntry>('/leaderboard', { method: 'POST', body: JSON.stringify(s) }),
  storeItems: () => request<StoreItem[]>('/store'),
  purchase: (p: PurchaseRequest) =>
    request<PurchaseResponse>('/store/purchase', { method: 'POST', body: JSON.stringify(p) }),
};
