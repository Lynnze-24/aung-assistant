import { createHash } from 'node:crypto';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

/*
 * Meetings with Aung: which times can be booked, and the link to the calendar. The times live here; the script in
 * calendar/ only says when Aung is busy and creates the meeting.
 */

/** Every day, Myanmar time. The last meeting ends at `to`. */
const HOURS = { from: 8, to: 22 };
const MINUTES = 30;
const NOTICE_HOURS = 2;
const DAYS_AHEAD = 30;
/** Upcoming meetings one email address can have. Once one is over or deleted, the next can be booked. */
export const PER_EMAIL = 2;
/** When a day is full, the next free one is looked for this far on. */
const LOOK_ON_DAYS = 7;

export const MEETING_RULES = `any day between ${HOURS.from}:00 and ${HOURS.to}:00 Myanmar time, from ${NOTICE_HOURS} hours to ${DAYS_AHEAD} days ahead`;

const MYANMAR = 'Asia/Yangon';
/** Myanmar has no summer time. */
const OFFSET = '+06:30';
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;

export type Busy = { start: string; end: string };
/** `when` is the visitor's time in words, for the invitation. `most` is how many upcoming meetings the email address can have. */
export type Booking = { id: string; start: string; when: string; name: string; email: string; topic: string; from: string; most: number };

export interface Calendar {
  busy(from: string, to: string, signal?: AbortSignal): Promise<Busy[]>;
  /** Books the slot and emails the invitation. The same id is never booked twice. */
  book(booking: Booking, signal?: AbortSignal): Promise<{ meet: string } | 'taken' | 'most'>;
}

/** Something the visitor can put right. The text is meant for the AI model. */
export class NotBooked extends Error {}

/** The visitor's time zone, or '' when the browser sent something else. */
export function zone(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 64) return '';
  try {
    const name = new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
    return name === 'Asia/Rangoon' ? MYANMAR : name;
  } catch {
    return '';
  }
}

const parts = (at: number, timeZone: string) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
const dateIn = (at: number, timeZone: string) => {
  const { year, month, day } = parts(at, timeZone);
  return `${year}-${month}-${day}`;
};
const clockIn = (at: number, timeZone: string) => {
  const { hour, minute } = parts(at, timeZone);
  return `${hour}:${minute}`;
};
/** "3:30 pm" can't be mistaken for the morning. */
const clock12 = (at: number, timeZone: string) => new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit' }).format(at).replace(/\s/g, ' ').toLowerCase();
const dayName = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(at).replace(',', '');

/** "Tuesday 29 December 2026, 3:00 pm" */
export const sayTime = (at: number, timeZone: string) => `${dayName(at, timeZone)}, ${clock12(at, timeZone)}`;

const city = (timeZone: string) => (timeZone === MYANMAR ? 'Myanmar' : timeZone.split('/').pop()!.replace(/_/g, ' '));

/** Both clocks, when the visitor's is a different one. */
export const sayTimes = (at: number, timeZone: string) =>
  !timeZone || slotId(at, timeZone) === slotId(at, MYANMAR)
    ? `${sayTime(at, MYANMAR)} Myanmar time`
    : `${sayTime(at, timeZone)} ${city(timeZone)} time (${dateIn(at, timeZone) === dateIn(at, MYANMAR) ? clock12(at, MYANMAR) : sayTime(at, MYANMAR)} Myanmar time)`;

/** How the model names a slot: always in the visitor's time, so it never has to work out another clock. */
const slotId = (at: number, timeZone: string) => `${dateIn(at, timeZone)}T${clockIn(at, timeZone)}`;
const bookable = (at: number, now: number) => at >= now + NOTICE_HOURS * 60 * MINUTE && at <= now + DAYS_AHEAD * DAY;

/** The start of every meeting on one Myanmar day. */
function slotsOn(date: string) {
  const first = Date.parse(`${date}T${String(HOURS.from).padStart(2, '0')}:00${OFFSET}`);
  return Array.from({ length: ((HOURS.to - HOURS.from) * 60) / MINUTES }, (_, i) => first + i * MINUTES * MINUTE);
}

/** A day elsewhere covers parts of two days in Myanmar. */
const slotsAround = (date: string, days: number) =>
  Array.from({ length: days + 2 }, (_, i) => new Date(Date.parse(date) + (i - 1) * DAY).toISOString().slice(0, 10)).flatMap(slotsOn);

/** The free times on a day of the visitor's calendar, or on the next day that has any. */
export async function freeTimes(calendar: Calendar, date: unknown, timeZone: string, now: number, signal?: AbortSignal) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new NotBooked('Give the date as YYYY-MM-DD.');
  const at = timeZone || MYANMAR;
  if (date < dateIn(now, at)) throw new NotBooked(`That day is over. Today is ${dateIn(now, at)}.`);

  const slots = slotsAround(date, LOOK_ON_DAYS + 1).filter((s) => bookable(s, now) && dateIn(s, at) >= date);
  if (!slots.length) throw new NotBooked(`Meetings can be booked ${MEETING_RULES}. That day is too far ahead.`);

  const busy = (await calendar.busy(new Date(slots[0]).toISOString(), new Date(slots.at(-1)! + MINUTES * MINUTE).toISOString(), signal)).map((b) => [Date.parse(b.start), Date.parse(b.end)]);
  const free = slots.filter((s) => !busy.some(([start, end]) => s < end && s + MINUTES * MINUTE > start));
  if (!free.length) return `No free time from ${date} to ${dateIn(slots.at(-1)!, at)}. Offer to look at a later date.`;

  const day = dateIn(free[0], at);
  const list = free.filter((s) => dateIn(s, at) === day);
  return [
    day === date ? '' : `Nothing is free on ${date}. The next day with free times:`,
    `Free start times on ${dayName(list[0], at)}, ${city(at)} time: ${list.map((s) => clock12(s, at)).join(', ')}.`,
    `No other time on that day is free. For book_meeting, write the start in the same time, for example ${slotId(list[0], at)}.`,
  ]
    .filter(Boolean)
    .join('\n');
}

const clip = (s: unknown, max: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export type Meeting = { start: number; name: string; email: string; topic: string };

/** Checks what the model wants to book. */
export function checkMeeting(input: unknown, timeZone: string, now: number): Meeting {
  const raw = (input ?? {}) as Record<string, unknown>;
  const meeting = { name: clip(raw.name, 100), email: clip(raw.email, 200).toLowerCase(), topic: clip(raw.topic, 1000) };
  if (!meeting.name || !meeting.topic) throw new NotBooked('Not booked: the name or the topic is empty. Ask for it.');
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/.test(meeting.email)) throw new NotBooked('Not booked: that is not a complete email address. Ask for it again.');

  const wanted = String(raw.start).slice(0, 16);
  const start = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(wanted) && !Number.isNaN(Date.parse(wanted)) && slotsAround(wanted.slice(0, 10), 1).find((s) => slotId(s, timeZone || MYANMAR) === wanted);
  if (!start) throw new NotBooked('Not booked: start must be one of the times free_times returned, written as YYYY-MM-DDTHH:MM.');
  if (!bookable(start, now)) throw new NotBooked(`Not booked: meetings can be booked ${MEETING_RULES}.`);
  return { ...meeting, start };
}

/** The same visitor asking for the same slot again gets the meeting that is already there. */
const bookingId = (m: Meeting) => createHash('sha256').update(`${m.start}|${m.email}`).digest('hex').slice(0, 32);

export async function bookMeeting(calendar: Calendar, meeting: Meeting, timeZone: string, from: string, signal?: AbortSignal) {
  const { start, name, email, topic } = meeting;
  const done = await calendar.book({ id: bookingId(meeting), start: new Date(start).toISOString(), when: sayTimes(start, timeZone), name, email, topic, from, most: PER_EMAIL }, signal);
  if (done === 'taken') throw new NotBooked('Not booked: that time was just taken. Call free_times again and offer another one.');
  if (done === 'most') throw new NotBooked(`Not booked: one email address can have ${PER_EMAIL} upcoming meetings, and this one has them already. Another one can be booked once one of them is over or cancelled. Offer to pass on a message instead, not to use another address.`);
  return done;
}

const ANSWER_MS = 9_000;

/** The calendar behind the script in calendar/. Its address and key are in one encrypted parameter in AWS. */
export function googleCalendar(parameter: string): Calendar {
  const ssm = new SSMClient({});
  let access: Promise<{ url: string; key: string }> | undefined;

  const ask = async (body: Record<string, unknown>, signal?: AbortSignal) => {
    access ??= ssm.send(new GetParameterCommand({ Name: parameter, WithDecryption: true })).then((r) => JSON.parse(r.Parameter!.Value!));
    const { url, key } = await access.catch((e) => {
      access = undefined;
      throw e;
    });
    const limit = AbortSignal.timeout(ANSWER_MS);
    const res = await fetch(url, { method: 'POST', body: JSON.stringify({ ...body, key }), signal: signal ? AbortSignal.any([signal, limit]) : limit });
    const text = await res.text();
    // Google answers with a web page when the script can't run
    if (!text.startsWith('{')) throw new Error(`the calendar script answered ${res.status} without data`);
    return JSON.parse(text) as { error?: string; busy?: Busy[]; meet?: string };
  };

  return {
    async busy(from, to, signal) {
      const { busy, error } = await ask({ action: 'busy', from, to }, signal);
      if (!busy) throw new Error(`the calendar script says: ${error}`);
      return busy;
    },
    async book(booking, signal) {
      const { meet, error } = await ask({ action: 'book', ...booking }, signal);
      if (error === 'taken' || error === 'most') return error;
      if (meet === undefined) throw new Error(`the calendar script says: ${error}`);
      return { meet };
    },
  };
}
