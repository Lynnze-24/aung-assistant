import assert from 'node:assert/strict';
import type { Booking, Busy, Calendar } from '../lambda/src/meetings';
import type { Call, Session, Store } from '../lambda/src/store';

/** The calendar, in memory. */
export function memoryCalendar(busy: Busy[] = []) {
  const booked: Booking[] = [];
  const end = (start: string) => new Date(Date.parse(start) + 30 * 60_000).toISOString();
  const taken = () => [...busy, ...booked.map(({ start }) => ({ start, end: end(start) }))];
  const calendar: Calendar = {
    busy: async (from, to) => taken().filter((b) => Date.parse(b.start) < Date.parse(to) && Date.parse(b.end) > Date.parse(from)),
    async book(b) {
      if (booked.some(({ id }) => id === b.id)) return { meet: 'https://meet.google.com/abc' };
      if ((await calendar.busy(b.start, end(b.start))).length) return 'taken';
      if (booked.filter(({ email }) => email === b.email).length >= b.most) return 'most';
      booked.push(b);
      return { meet: 'https://meet.google.com/abc' };
    },
  };
  return { calendar, booked };
}

/** The database, in memory. */
export function memoryStore() {
  const sessions = new Map<string, Session>();
  const calls = new Map<string, Call>();
  const counters = new Map<string, number>();
  const store: Store = {
    getSession: async (id) => structuredClone(sessions.get(id)),
    putSession: async (id, s) => {
      // DynamoDB refuses these too
      assert.ok(Object.values(s).every((v) => v !== undefined), 'a session must not hold undefined');
      sessions.set(id, structuredClone(s));
    },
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
