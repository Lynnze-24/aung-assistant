import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { createApi, type ApiDeps } from '../lambda/src/api';
import { memoryStore } from './helpers';

const ORIGIN = 'https://astrids.dev';

function setup(over: Partial<ApiDeps> = {}) {
  const memory = memoryStore();
  const asked: { sessionId: string; text: string; attrs: Record<string, string> }[] = [];
  const started: Record<string, string>[] = [];
  const stopped: string[] = [];
  const api = createApi({
    store: memory.store,
    ask: async (sessionId, text, attrs) => {
      asked.push({ sessionId, text, attrs });
      return { reply: 'hello', trouble: false };
    },
    startCall: async (attrs) => {
      started.push(attrs);
      return { contactId: `contact-${started.length}`, meeting: { MeetingId: 'm' }, attendee: { AttendeeId: 'a' } };
    },
    stopCall: async (id) => void stopped.push(id),
    origins: [ORIGIN],
    chatCaps: { daily: 5, monthly: 100 },
    callCaps: { daily: 3, monthly: 100 },
    perVisitor: { chat: 3, call: 1 },
    maxCallSeconds: 300,
    phoneNumber: '',
    ...over,
  });
  const send = async (routeKey: string, body?: unknown, { ip = '1.1.1.1', origin = ORIGIN }: { ip?: string; origin?: string } = {}) => {
    const res = await api({
      routeKey,
      headers: { origin },
      body: typeof body === 'string' ? body : JSON.stringify(body ?? {}),
      isBase64Encoded: false,
      requestContext: { http: { sourceIp: ip } },
    } as unknown as APIGatewayProxyEventV2);
    return { status: res.statusCode, body: JSON.parse(res.body!) };
  };
  return { ...memory, asked, started, stopped, send };
}

test('config needs no origin and reports the number only when there is one', async () => {
  assert.deepEqual((await setup().send('GET /config', undefined, { origin: '' })).body, { phoneNumber: null, maxCallSeconds: 300 });
  assert.equal((await setup({ phoneNumber: '+15550100' }).send('GET /config')).body.phoneNumber, '+15550100');
});

test('other websites are turned away', async () => {
  const t = setup();
  assert.equal((await t.send('POST /chat', { text: 'hi' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal(t.asked.length, 0);
});

test('chat starts a session and carries it on', async () => {
  const t = setup();
  const first = await t.send('POST /chat', { text: ' hi ', site: 'astrid', lang: 'ja', tz: 'Asia/Tokyo' });
  assert.equal(first.status, 200);
  assert.equal(first.body.reply, 'hello');
  await t.send('POST /chat', { text: 'more', sessionId: first.body.sessionId });
  assert.equal(t.asked[1].sessionId, first.body.sessionId);
  assert.deepEqual(t.asked[0], { sessionId: first.body.sessionId, text: 'hi', attrs: { site: 'astrid', lang: 'ja', tz: 'Asia/Tokyo', channel: 'chat' } });
});

test('bad input is refused before anything is spent', async () => {
  const t = setup();
  const bad = [{ text: '' }, { text: 'x'.repeat(1001) }, { text: 5 }, { text: 'hi', sessionId: '../x' }, '[1]', '{oops', 'x'.repeat(7000)];
  for (const body of bad) assert.equal((await t.send('POST /chat', body)).status, 400);
  assert.equal(t.asked.length, 0);
  assert.equal(t.counters.size, 0);
});

test('unknown site and language fall back to safe values', async () => {
  const t = setup();
  await t.send('POST /chat', { text: 'hi', site: '<script>', lang: 'xx' });
  assert.deepEqual(t.asked[0].attrs, { site: 'portfolio', lang: 'en', tz: '', channel: 'chat' });
});

test('one visitor has a limit, and all visitors together have one', async () => {
  const t = setup();
  const status = async (ip: string) => (await t.send('POST /chat', { text: 'hi' }, { ip })).body.error ?? 'ok';
  assert.deepEqual([await status('a'), await status('a'), await status('a'), await status('a')], ['ok', 'ok', 'ok', 'too_many']);
  assert.deepEqual([await status('b'), await status('b'), await status('b')], ['ok', 'ok', 'full']);
});

test('stored counters never contain the visitor address', async () => {
  const t = setup();
  await t.send('POST /chat', { text: 'hi' }, { ip: '203.0.113.7' });
  assert.ok([...t.counters.keys()].every((k) => !k.includes('203.0.113.7')));
});

test('a call starts, is limited, and ends only with its own id', async () => {
  const t = setup();
  const res = await t.send('POST /call', { site: 'portfolio' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.meeting, { MeetingId: 'm' });
  assert.equal(t.started[0].callId, res.body.callId);
  assert.equal(JSON.stringify(res.body).includes('contact-1'), false);
  assert.equal((await t.send('POST /call', {})).body.error, 'too_many');

  await t.send('POST /call/end', { callId: '00000000-0000-0000-0000-000000000000' });
  assert.deepEqual(t.stopped, []);
  await t.send('POST /call/end', { callId: res.body.callId });
  assert.deepEqual(t.stopped, ['contact-1']);
});

test('trouble behind the scenes becomes a plain "unavailable"', async () => {
  const log = console.error;
  console.error = () => {};
  const broken = setup({ ask: async () => Promise.reject(new Error('secret detail')) });
  const res = await broken.send('POST /chat', { text: 'hi' });
  console.error = log;
  assert.deepEqual([res.status, res.body], [503, { error: 'unavailable' }]);
  const trouble = setup({ ask: async () => ({ reply: 'sorry', trouble: true }) });
  assert.equal((await trouble.send('POST /chat', { text: 'hi' })).status, 503);
});
