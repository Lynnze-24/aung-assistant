import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LexV2Event } from 'aws-lambda';
import type { Lead, Question } from '../lambda/src/brain';
import { chunks, createFulfil, subjectFor, type FulfilDeps } from '../lambda/src/fulfil';
import type { Meeting } from '../lambda/src/meetings';
import { memoryCalendar, memoryStore } from './helpers';

const LEAD: Lead = { name: 'Mya', contact: 'mya@example.com', message: 'A website for my shop' };

function setup(over: Partial<FulfilDeps> = {}) {
  const memory = memoryStore();
  const asked: Question[] = [];
  const mailed: Lead[] = [];
  const met: Meeting[] = [];
  const { calendar, booked } = memoryCalendar();
  const clock = { now: Date.UTC(2026, 11, 25) };
  const fulfil = createFulfil({
    store: memory.store,
    think: async (q) => {
      asked.push(q);
      return `answer to: ${q.text}`;
    },
    notify: async (lead) => void mailed.push(lead),
    calendar,
    notifyMeeting: async (meeting) => void met.push(meeting),
    callCaps: { daily: 2, monthly: 10 },
    maxCallSeconds: 300,
    now: () => clock.now,
    ...over,
  });
  const say = (text: string, attrs: Record<string, string>, intent = 'FallbackIntent', sessionId = 's1') =>
    fulfil({
      sessionId,
      inputTranscript: text,
      sessionState: { sessionAttributes: attrs, intent: { name: intent, state: 'ReadyForFulfillment', slots: {} } },
    } as unknown as LexV2Event);
  return { ...memory, asked, mailed, met, booked, clock, say };
}

const chat = { channel: 'chat', site: 'astrid', lang: 'my' };
const call = { channel: 'call', site: 'portfolio', callId: 'c1' };

test('a chat turn answers, keeps listening and remembers the conversation', async () => {
  const t = setup();
  const first = await t.say('မင်္ဂလာပါ', chat);
  assert.equal(first.sessionState.dialogAction?.type, 'ElicitIntent');
  assert.deepEqual(first.messages, [{ contentType: 'PlainText', content: 'answer to: မင်္ဂလာပါ' }]);
  assert.deepEqual([t.asked[0].site, t.asked[0].channel, t.asked[0].lang], ['astrid', 'chat', 'my']);

  await t.say('and prices?', chat);
  assert.deepEqual(t.asked[1].turns, [
    { role: 'user', text: 'မင်္ဂလာပါ' },
    { role: 'assistant', text: 'answer to: မင်္ဂလာပါ' },
  ]);
});

test('history stays bounded and always starts with the visitor', async () => {
  const t = setup();
  for (let i = 0; i < 15; i++) await t.say(`q${i}`, chat);
  const { turns } = t.sessions.get('s1')!;
  assert.equal(turns.length, 16);
  assert.equal(turns[0].role, 'user');
  assert.equal(turns.at(-1)!.text, 'answer to: q14');
});

test('a silent caller is asked once, then the call ends', async () => {
  const t = setup();
  const first = await t.say('', call);
  assert.equal(first.sessionState.dialogAction?.type, 'ElicitIntent');
  const second = await t.say('', first.sessionState.sessionAttributes as Record<string, string>);
  assert.equal(second.sessionState.dialogAction?.type, 'Close');
  assert.equal(second.sessionState.intent?.state, 'Fulfilled');
  assert.equal(t.asked.length, 0);
});

test('speaking again resets the silence check', async () => {
  const t = setup();
  const quiet = await t.say('', call);
  const spoke = await t.say('who is Aung', quiet.sessionState.sessionAttributes as Record<string, string>);
  const again = await t.say('', spoke.sessionState.sessionAttributes as Record<string, string>);
  assert.equal(again.sessionState.dialogAction?.type, 'ElicitIntent');
});

test('goodbye ends a call, but not inside a longer sentence and not in a chat', async () => {
  const t = setup();
  assert.equal((await t.say("no that's all", call, 'Goodbye')).sessionState.dialogAction?.type, 'Close');
  assert.equal((await t.say("that's all I know about Astrid so tell me more", call, 'Goodbye')).sessionState.dialogAction?.type, 'ElicitIntent');
  assert.equal((await t.say('bye', chat, 'Goodbye', 's2')).sessionState.dialogAction?.type, 'ElicitIntent');
});

test('a call ends at its time limit without asking the model', async () => {
  const t = setup();
  await t.say('hello', call);
  t.clock.now += 301_000;
  const late = await t.say('one more thing', call);
  assert.equal(late.sessionState.dialogAction?.type, 'Close');
  assert.equal(t.asked.length, 1);
});

test('phone calls count against the limits; calls from the website were counted already', async () => {
  const t = setup();
  const phone = { channel: 'call', site: 'portfolio' };
  const type = async (id: string, attrs: Record<string, string>) => (await t.say('hello', attrs, 'FallbackIntent', id)).sessionState.dialogAction?.type;
  assert.deepEqual([await type('p1', phone), await type('p1', phone), await type('p2', phone)], ['ElicitIntent', 'ElicitIntent', 'ElicitIntent']);
  assert.equal(await type('p3', phone), 'Close');
  assert.equal(await type('w1', call), 'ElicitIntent');
});

test('messages reach Aung, at most two per conversation', async () => {
  const errors: string[] = [];
  const t = setup({
    think: async (q) => {
      await q.sendLead(LEAD).catch((e: Error) => errors.push(e.message));
      return 'done';
    },
  });
  await t.say('1', chat);
  await t.say('2', chat);
  await t.say('3', chat);
  assert.equal(t.mailed.length, 2);
  assert.match(errors[0], /^Not sent/);
  assert.equal(t.sessions.get('s1')!.leads, 2);
});

test('when the model fails, the visitor hears so and a message already sent stays counted', async () => {
  const t = setup({
    think: async (q) => {
      await q.sendLead(LEAD);
      throw new Error('timeout');
    },
  });
  const log = console.error;
  console.error = () => {};
  const res = await t.say('hi', chat);
  console.error = log;
  assert.equal(res.sessionState.dialogAction?.type, 'ElicitIntent');
  assert.equal(res.sessionState.sessionAttributes?.trouble, '1');
  assert.equal(t.sessions.get('s1')!.leads, 1);
  assert.deepEqual(t.sessions.get('s1')!.turns, []);
});

const MEETING = { start: '2026-12-29T15:00', name: 'Mya', email: 'mya@example.com', topic: 'A website for my shop' };
const never = new AbortController().signal;

test('a conversation can book several meetings, never the same time twice, and Aung hears about each', async () => {
  const said: string[] = [];
  const t = setup({
    think: async (q) => {
      const start = ['2026-12-29T17:30', '2026-12-29T18:00', '2026-12-29T18:00'][said.length];
      await q.bookMeeting({ ...MEETING, start, email: `${said.length}@example.com` }, never).then((s) => said.push(s), (e: Error) => said.push(e.message));
      return q.meetings.join(' + ');
    },
  });
  await t.say('1', { ...chat, tz: 'Asia/Tokyo' });
  await t.say('2', { ...chat, tz: 'Asia/Tokyo' });
  const third = await t.say('3', { ...chat, tz: 'Asia/Tokyo' });
  assert.match(said[0], /booked for Tuesday 29 December 2026, 5:30 pm Tokyo time \(3:00 pm Myanmar time\).*0@example\.com/);
  assert.match(said[1], /booked for Tuesday 29 December 2026, 6:00 pm/);
  assert.match(said[2], /^Not booked: that time was just taken/);
  assert.match((third.messages![0] as { content: string }).content, /5:30 pm Tokyo.*0@example\.com \+ .*6:00 pm Tokyo.*1@example\.com/);
  assert.deepEqual([t.booked.length, t.met.length, t.booked[0].from], [2, 2, 'astrids.dev']);
  // the conversation keeps how each meeting was made, and nothing for the one that was refused
  assert.deepEqual((await t.store.getSession('s1'))!.turns.map((turn) => turn.booked?.[0].input.email), [undefined, '0@example.com', undefined, '1@example.com', undefined, undefined]);
});

test('a time zone the visitor names is remembered for the booking', async () => {
  const said: string[] = [];
  const t = setup({
    think: async (q) => {
      said.push(q.tz, said.length ? await q.bookMeeting({ ...MEETING, start: '2026-12-29T09:00' }, never) : await q.freeTimes('2026-12-29', 'Europe/London', never));
      return 'done';
    },
  });
  await t.say('1', { ...chat, tz: 'Asia/Tokyo' });
  await t.say('2', { ...chat, tz: 'Asia/Tokyo' });
  assert.match(said[1], /London time/);
  assert.equal(said[2], 'Europe/London');
  assert.match(said[3], /9:00 am London time \(3:30 pm Myanmar time\)/);
});

test("the browser's time zone is used when the visitor names none", async () => {
  const t = setup({ think: (q) => q.freeTimes('2026-12-29', '', never) });
  const res = await t.say('1', { ...chat, tz: 'Asia/Tokyo' });
  assert.match((res.messages![0] as { content: string }).content, /Tokyo time: 12:00 am, 10:30 am/);
});

test('when the calendar is down, the model gets advice instead of the error, and a lost booking can be repeated', async () => {
  const said: string[] = [];
  let down = true;
  const { calendar, booked } = memoryCalendar();
  const t = setup({
    calendar: {
      busy: async () => Promise.reject(new Error('secret address')),
      // the meeting is made, but the answer gets lost
      book: async (b) => {
        const done = await calendar.book(b);
        if (down) throw new Error('timeout');
        return done;
      },
    },
    think: async (q) => {
      const note = (e: Error) => said.push(e.message);
      await q.freeTimes('2026-12-29', q.tz, never).catch(note);
      await q.bookMeeting(MEETING, never).catch(note);
      down = false;
      return q.bookMeeting(MEETING, never);
    },
  });
  const log = console.error;
  console.error = () => {};
  const res = await t.say('book it', chat);
  console.error = log;
  assert.match(said[0], /can't be read right now/);
  assert.match(said[1], /Call book_meeting once more/);
  assert.match((res.messages![0] as { content: string }).content, /is booked for Tuesday/);
  assert.equal(booked.length, 1);
});

test('long answers are split into pieces Lex accepts and join back unchanged', () => {
  const text = 'word '.repeat(500).trim();
  const parts = chunks(text);
  assert.ok(parts.every((p) => p.length <= 1000));
  assert.equal(parts.join(''), text);
  assert.ok(chunks('x'.repeat(20_000)).length <= 5);
  assert.deepEqual(chunks('short'), ['short']);
});

test('email subjects are short, single-line ASCII', () => {
  assert.equal(subjectFor(LEAD, 'astrid'), 'New inquiry from Mya (astrid)');
  assert.equal(subjectFor({ ...LEAD, name: 'မြ' }, 'portfolio'), 'New inquiry from a visitor (portfolio)');
  const s = subjectFor({ ...LEAD, name: `a\nBcc: x@y.z ${'b'.repeat(200)}` }, 'astrid');
  assert.ok(s.length < 100 && /^[\x20-\x7e]+$/.test(s));
});
