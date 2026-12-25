import type { Call, Session, Store } from '../lambda/src/store';

/** The database, in memory. */
export function memoryStore() {
  const sessions = new Map<string, Session>();
  const calls = new Map<string, Call>();
  const counters = new Map<string, number>();
  const store: Store = {
    getSession: async (id) => structuredClone(sessions.get(id)),
    putSession: async (id, s) => void sessions.set(id, structuredClone(s)),
    getCall: async (id) => calls.get(id),
    putCall: async (id, c) => void calls.set(id, c),
    take: async (counter, limit) => {
      const n = counters.get(counter) ?? 0;
      if (n >= limit) return false;
      counters.set(counter, n + 1);
      return true;
    },
  };
  return { store, sessions, calls, counters };
}
