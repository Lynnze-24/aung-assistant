import { createServer } from 'node:http';
import type { APIGatewayProxyEventV2, LexV2Event } from 'aws-lambda';
import { createApi } from '../lambda/src/api';
import { createFulfil } from '../lambda/src/fulfil';
import { memoryCalendar, memoryStore } from '../test/helpers';

/*
 * The assistant's API on this computer, for working on the websites without AWS:
 *   npm run mock
 *   NEXT_PUBLIC_ASSISTANT_API=http://localhost:4010 npm run dev      (in a website)
 * The real code runs; only the AI model and Amazon Connect are stand-ins. Write "fail" or "limit" to see the errors.
 */

const PORT = 4010;
const { store } = memoryStore();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const fulfil = createFulfil({
  store,
  think: async (q) => {
    await wait(900);
    if (/fail/i.test(q.text)) throw new Error('asked to fail');
    return `This is a stand-in answer to "${q.text}" (${q.site}, ${q.lang}, ${q.turns.length} earlier turns).\n\nSee https://astrids.dev for more.`;
  },
  notify: async () => {},
  calendar: memoryCalendar().calendar,
  notifyMeeting: async () => {},
  meetingsPerDay: 99,
  callCaps: { daily: 99, monthly: 99 },
  maxCallSeconds: 300,
});

const api = createApi({
  store,
  ask: async (sessionId, text, sessionAttributes) => {
    const event = { sessionId, inputTranscript: text, sessionState: { sessionAttributes, intent: { name: 'FallbackIntent', state: 'ReadyForFulfillment', slots: {} } } };
    const res = await fulfil(event as unknown as LexV2Event);
    return {
      reply: (res.messages ?? []).map((m) => ('content' in m ? m.content : '')).join(''),
      trouble: res.sessionState.sessionAttributes?.trouble === '1',
    };
  },
  startCall: async () => ({ contactId: 'mock', meeting: { MeetingId: 'mock' }, attendee: { AttendeeId: 'mock' } }),
  stopCall: async () => console.log('call ended'),
  origins: ['http://localhost:3000', 'http://localhost:3100', 'http://localhost:3200'],
  chatCaps: { daily: 999, monthly: 999 },
  callCaps: { daily: 99, monthly: 99 },
  perVisitor: { chat: 999, call: 99 },
  maxCallSeconds: 300,
  phoneNumber: process.env.PHONE_NUMBER ?? '',
});

createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', async () => {
    res.setHeader('access-control-allow-origin', req.headers.origin ?? '*');
    res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') return res.end();
    if (/"text":"limit"/.test(body)) return res.writeHead(429, { 'content-type': 'application/json' }).end('{"error":"too_many"}');
    const event = { routeKey: `${req.method} ${req.url}`, headers: req.headers, body, requestContext: { http: { sourceIp: '127.0.0.1' } } };
    const out = await api(event as unknown as APIGatewayProxyEventV2);
    res.writeHead(out.statusCode ?? 200, out.headers as Record<string, string>).end(out.body);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`mock API on http://localhost:${PORT}`));
