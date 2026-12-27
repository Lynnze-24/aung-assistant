import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { bookMeeting, checkMeeting, freeTimes, NotBooked, sayTimes, zone, type Calendar } from '../lambda/src/meetings';
import { memoryCalendar } from './helpers';

/** Sunday 27 December 2026, 13:05 in Myanmar */
const NOW = Date.parse('2026-12-27T13:05:00+06:30');
const at = (myanmar: string) => new Date(`${myanmar}:00+06:30`).toISOString();
const wanted = { start: '2026-12-29T15:00', name: 'Mya', email: 'Mya@Example.com', topic: 'A website for my shop' };

test('a free day has 28 half hours, from 8:00 to the one that ends at 22:00', async () => {
  const text = await freeTimes(memoryCalendar().calendar, '2026-12-29', 'Asia/Yangon', NOW);
  assert.match(text, /Tuesday,? 29 December 2026/);
  const times = text.match(/\d+:\d\d [ap]m/g)!;
  assert.equal(times.length, 28);
  assert.deepEqual([times[0], times.at(-1)], ['8:00 am', '9:30 pm']);
});

test('weekends count too, and today starts two hours from now', async () => {
  const text = await freeTimes(memoryCalendar().calendar, '2026-12-27', 'Asia/Yangon', NOW);
  assert.match(text, /Sunday/);
  assert.match(text, /time: 3:30 pm, 4:00 pm.*2026-12-27T15:30/s);
});

test('an appointment takes away every slot it touches', async () => {
  const { calendar } = memoryCalendar([{ start: at('2026-12-29T09:15'), end: at('2026-12-29T10:30') }]);
  const text = await freeTimes(calendar, '2026-12-29', 'Asia/Yangon', NOW);
  assert.match(text, /: 8:00 am, 8:30 am, 10:30 am, 11:00 am/);
});

test('a visitor elsewhere sees their own day and clock', async () => {
  // 8:00 to 21:30 in Myanmar is 10:30 to midnight in Tokyo
  const tokyo = await freeTimes(memoryCalendar().calendar, '2026-12-29', 'Asia/Tokyo', NOW);
  assert.match(tokyo, /29 December 2026, Tokyo time: 12:00 am, 10:30 am, .*11:30 pm\.\n.*2026-12-29T00:00/s);
  // and the evening before until the morning in New York
  const newYork = await freeTimes(memoryCalendar().calendar, '2026-12-29', 'America/New_York', NOW);
  assert.match(newYork, /: 12:00 am, .*10:00 am, 8:30 pm, .*11:30 pm\./s);
});

test('a full day leads to the next free one', async () => {
  const { calendar } = memoryCalendar([{ start: at('2026-12-29T00:00'), end: at('2026-12-30T21:30') }]);
  const text = await freeTimes(calendar, '2026-12-29', 'Asia/Yangon', NOW);
  assert.match(text, /Nothing is free on 2026-12-29/);
  assert.match(text, /30 December 2026.*: 9:30 pm\.\n/s);
  const { calendar: full } = memoryCalendar([{ start: at('2026-12-01T00:00'), end: at('2027-12-31T00:00') }]);
  assert.match(await freeTimes(full, '2026-12-29', 'Asia/Yangon', NOW), /^No free time from 2026-12-29 to/);
});

test('days that are over, too far ahead or not a date are refused', async () => {
  const { calendar } = memoryCalendar();
  await assert.rejects(freeTimes(calendar, '2026-12-26', 'Asia/Yangon', NOW), NotBooked);
  await assert.rejects(freeTimes(calendar, '2027-03-01', 'Asia/Yangon', NOW), /too far ahead/);
  for (const date of ['tomorrow', '2026-13-40', undefined]) await assert.rejects(freeTimes(calendar, date, '', NOW), /YYYY-MM-DD/);
});

test('only a real slot with complete details can be booked', () => {
  assert.deepEqual(checkMeeting(wanted, 'Asia/Yangon', NOW), { start: Date.parse(at('2026-12-29T15:00')), name: 'Mya', email: 'mya@example.com', topic: 'A website for my shop' });
  for (const [change, problem] of [
    [{ start: '2026-12-29T07:30' }, /free_times/],
    [{ start: '2026-12-29T22:00' }, /free_times/],
    [{ start: '2026-12-29T15:10' }, /free_times/],
    [{ start: 'Tuesday at three' }, /free_times/],
    [{ start: '2026-12-27T14:30' }, /from 2 hours to 30 days/],
    [{ start: '2027-02-10T15:00' }, /from 2 hours to 30 days/],
    [{ email: 'mya at example' }, /email/],
    [{ email: 'mya@example.com, all@example.com' }, /email/],
    [{ name: ' ' }, /name/],
    [{ topic: '' }, /topic/],
  ] as const)
    assert.throws(() => checkMeeting({ ...wanted, ...change }, 'Asia/Yangon', NOW), (e: Error) => e instanceof NotBooked && problem.test(e.message), JSON.stringify(change));
});

test("a slot is named in the visitor's own time, also when it falls on another day in Myanmar", () => {
  const start = (value: string, tz: string) => new Date(checkMeeting({ ...wanted, start: value }, tz, NOW).start).toISOString();
  assert.equal(start('2026-12-29T17:30', 'Asia/Tokyo'), at('2026-12-29T15:00'));
  assert.equal(start('2026-12-28T20:30', 'America/New_York'), at('2026-12-29T08:00'));
  assert.equal(start('2026-12-29T09:15:00', 'Asia/Kathmandu'), at('2026-12-29T10:00'));
  assert.throws(() => start('2026-12-29T09:00', 'Asia/Tokyo'), /free_times/);
});

test('times are said in both clocks only when they differ', () => {
  const start = Date.parse(at('2026-12-29T15:00'));
  assert.equal(sayTimes(start, 'Asia/Yangon'), 'Tuesday 29 December 2026, 3:00 pm Myanmar time');
  assert.equal(sayTimes(start, 'Asia/Tokyo'), 'Tuesday 29 December 2026, 5:30 pm Tokyo time (3:00 pm Myanmar time)');
  assert.equal(sayTimes(Date.parse(at('2026-12-29T08:00')), 'America/New_York'), 'Monday 28 December 2026, 8:30 pm New York time (Tuesday 29 December 2026, 8:00 am Myanmar time)');
});

test('time zones come from the browser, so they are checked', () => {
  assert.equal(zone('Asia/Tokyo'), 'Asia/Tokyo');
  assert.equal(zone('Asia/Rangoon'), 'Asia/Yangon');
  for (const bad of ['Mars/Base', '', 5, undefined, 'x'.repeat(100)]) assert.equal(zone(bad), '');
});

/* The script that runs in Google, with stand-ins for what Google gives it. */
function googleScript(key = 'secret') {
  const events = new Map<string, any>();
  const sent: any[] = [];
  const clock = { now: NOW };
  const code = readFileSync(new URL('../calendar/Code.js', import.meta.url), 'utf8').replace("KEY_HASH = ''", `KEY_HASH = '${createHash('sha256').update('secret').digest('hex')}'`);
  const context = createContext({
    Date: class extends Date {
      constructor(at: string | number = clock.now) {
        super(at);
      }
    },
    console: { error() {}, log() {} },
    Calendar: {
      Freebusy: {
        query: ({ timeMin, timeMax }: { timeMin: string; timeMax: string }) => ({
          calendars: { primary: { busy: [...events.values()].filter((e) => e.status === 'confirmed').map((e) => ({ start: e.start.dateTime, end: e.end.dateTime })).filter((b) => b.start < timeMax && b.end > timeMin) } },
        }),
      },
      Events: {
        get: (_: string, id: string) => {
          if (!events.has(id)) throw new Error('Not Found');
          return events.get(id);
        },
        list: (_: string, { privateExtendedProperty, timeMin }: { privateExtendedProperty: string; timeMin: string }) => ({
          items: [...events.values()].filter((e) => e.status === 'confirmed' && `bookedBy=${e.extendedProperties.private.bookedBy}` === privateExtendedProperty && e.end.dateTime > timeMin),
        }),
        insert: (event: any, _: string, options: unknown) => {
          if (events.has(event.id)) throw new Error('The requested identifier already exists.');
          const made = { ...event, status: 'confirmed', hangoutLink: 'https://meet.google.com/abc' };
          events.set(event.id, made);
          // plain copies: the script lives in a world of its own
          sent.push(structuredClone({ event, options }));
          return made;
        },
      },
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { DigestAlgorithm: {}, Charset: {}, computeDigest: (_: unknown, text: string) => [...createHash('sha256').update(text).digest()].map((b) => (b > 127 ? b - 256 : b)) },
    ContentService: { MimeType: {}, createTextOutput: (text: string) => ({ setMimeType: () => text }) },
  });
  runInContext(code, context);
  const ask = (body: object) => JSON.parse((context as any).doPost({ postData: { contents: JSON.stringify({ key, ...body }) } }));
  const calendar: Calendar = {
    busy: async (from, to) => ask({ action: 'busy', from, to }).busy,
    book: async (b) => {
      const { error, meet } = ask({ action: 'book', ...b });
      return error ?? { meet };
    },
  };
  return { ask, events, sent, clock, calendar };
}

test('the Google script answers nobody without the key', () => {
  assert.deepEqual(googleScript('wrong').ask({ action: 'busy', from: at('2026-12-29T08:00'), to: at('2026-12-29T22:00') }), { error: 'not_allowed' });
});

test('the Google script books a free slot with an invitation and a Meet link, and never twice', async () => {
  const google = googleScript();
  const meeting = checkMeeting(wanted, 'Asia/Yangon', NOW);
  const { calendar } = google;
  assert.deepEqual(await bookMeeting(calendar, meeting, 'Asia/Tokyo', 'astrids.dev'), { meet: 'https://meet.google.com/abc' });
  const { event, options } = google.sent[0];
  assert.deepEqual(options, { conferenceDataVersion: 1, sendUpdates: 'all' });
  assert.deepEqual([event.start.dateTime, event.end.dateTime], [at('2026-12-29T15:00'), at('2026-12-29T15:30')]);
  assert.match(event.description, /^A website for my shop\n\nTuesday 29 December 2026, 5:30 pm Tokyo time \(3:00 pm Myanmar time\)\n\nBooked/);
  assert.deepEqual(event.attendees, [{ email: 'mya@example.com', displayName: 'Mya' }]);
  // Google allows only these characters in an id
  assert.match(event.id, /^[a-v0-9]{5,1024}$/);

  // asked again after a lost answer
  assert.deepEqual(await bookMeeting(calendar, meeting, 'Asia/Tokyo', 'astrids.dev'), { meet: 'https://meet.google.com/abc' });
  assert.equal(google.sent.length, 1);
  // somebody else wants the same slot
  await assert.rejects(bookMeeting(calendar, { ...meeting, email: 'other@example.com' }, 'Asia/Tokyo', 'astrids.dev'), /just taken/);
  assert.equal(google.sent.length, 1);
  assert.doesNotMatch(await freeTimes(calendar, '2026-12-29', 'Asia/Yangon', NOW), / 3:00 pm/);

  // Aung deletes the meeting, and the visitor books the same slot again
  google.events.get(event.id).status = 'cancelled';
  await bookMeeting(calendar, meeting, 'Asia/Tokyo', 'astrids.dev');
  assert.equal(google.sent.length, 2);
  await bookMeeting(calendar, meeting, 'Asia/Tokyo', 'astrids.dev');
  assert.equal(google.sent.length, 2);
});

test('one email address can have two upcoming meetings, until one is over or deleted', async () => {
  const google = googleScript();
  const book = (start: string, email = 'mya@example.com') => bookMeeting(google.calendar, { ...checkMeeting(wanted, 'Asia/Yangon', NOW), start: Date.parse(at(start)), email }, 'Asia/Yangon', 'astrids.dev');
  await book('2026-12-29T15:00');
  await book('2026-12-30T15:00');
  await assert.rejects(book('2026-12-31T15:00'), /^Error: Not booked: one email address can have 2 upcoming meetings/);
  // asking for the same one again is no new meeting, and somebody else is free to book
  await book('2026-12-30T15:00');
  await book('2026-12-31T15:00', 'other@example.com');
  assert.equal(google.sent.length, 3);

  google.clock.now = Date.parse(at('2026-12-29T15:31'));
  await book('2027-01-01T15:00');
  await assert.rejects(book('2027-01-02T15:00'), /upcoming meetings/);
  google.events.get(google.sent[1].event.id).status = 'cancelled';
  await book('2027-01-02T15:00');
  assert.equal(google.sent.length, 5);
});
