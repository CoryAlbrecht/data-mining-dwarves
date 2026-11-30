import type { GameStorage } from './reset.ts';

/** A test Storage over `store`, for code that takes `localStorage` or `sessionStorage`. */
export function fakeStorage(store: Map<string, string>): GameStorage {
  return {
    get length() {
      return store.size;
    },
    key: (i) => [...store.keys()][i] ?? null,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, v),
    removeItem: (k) => void store.delete(k),
  };
}
