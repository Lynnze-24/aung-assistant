import assert from 'node:assert/strict';
import { createServer, type ServerHttp2Session } from 'node:http2';
import { after, before, beforeEach, test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { bedrockBrain, forSpeech, situation, strayWords, type Lead, type Question } from '../lambda/src/brain';

/* Runs the real Bedrock client against a local stand-in for Bedrock, so the actual requests are checked. */

type Block = { text: string } | { toolUse: { toolUseId: string; name: string; input: unknown } } | { reasoningContent: { redactedContent: string } };
let replies: ({ content: Block[]; stopReason: string } | 'busy')[] = [];
let requests: { path: string; body: any }[] = [];

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    requests.push({ path: req.url!, body: JSON.parse(raw) });
    const next = replies.shift()!;
    res.setHeader('content-type', 'application/json');
    if (next === 'busy') return res.writeHead(429, { 'x-amzn-errortype': 'ThrottlingException' }).end('{"message":"Too many requests"}');
    const { content, stopReason } = next;
    res.end(JSON.stringify({ output: { message: { role: 'assistant', content } }, stopReason, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }, metrics: { latencyMs: 1 } }));
  });
});

const sessions = new Set<ServerHttp2Session>();
server.on('session', (s) => sessions.add(s));

let think: ReturnType<typeof bedrockBrain>;
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  // throwaway values: the client insists on signing its requests
  Object.assign(process.env, {
    AWS_REGION: 'ap-southeast-1',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
    AWS_ENDPOINT_URL_BEDROCK_RUNTIME: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  });
  think = bedrockBrain('global.amazon.ergo-1.0', 'apac.amazon.nova-pro-v1:0');
});
after(() => {
  server.close();
  // the client keeps its connection open, which would keep the tests running
  for (const s of sessions) s.destroy();
});
beforeEach(() => {
  replies = [];
  requests = [];
});

const text = (t: string) => ({ content: [{ text: t }], stopReason: 'end_turn' });
const q = (over: Partial<Question> = {}): Question => ({
  site: 'portfolio',
  channel: 'chat',
  lang: 'en',
  turns: [],
  text: 'Who is Aung?',
  leads: 0,
  sendLead: async () => {},
  tz: 'Asia/Yangon',
  meetings: [],
  freeTimes: async () => 'free: 15:00',
  bookMeeting: async () => 'The meeting is booked for Tuesday.',
  ...over,
});

test('asks the chosen model with the facts, the history and the question', async () => {
  replies = [text('Aung is a senior software engineer.')];
  const turns = [
    { role: 'user' as const, text: 'hi' },
    { role: 'assistant' as const, text: 'hello' },
  ];
  assert.equal(await think(q({ turns })), 'Aung is a senior software engineer.');
  const { path, body } = requests[0];
  assert.equal(decodeURIComponent(path), '/model/global.amazon.ergo-1.0/converse');
  assert.match(body.system[0].text, /Bago/);
  assert.deepEqual(body.system[1], { cachePoint: { type: 'default' } });
  assert.deepEqual(body.messages, [
    { role: 'user', content: [{ text: 'hi' }] },
    { role: 'assistant', content: [{ text: 'hello' }] },
    { role: 'user', content: [{ text: 'Who is Aung?' }] },
  ]);
  // the model refuses requests with a temperature
  assert.deepEqual(body.inferenceConfig, { maxTokens: 8192 });
});

test('each website is told only its own facts', async () => {
  replies = [text('ok'), text('ok')];
  await think(q({ site: 'portfolio' }));
  await think(q({ site: 'astrid' }));
  const [aung, studio] = requests.map((r) => r.body.system[0].text as string);
  assert.match(aung, /Work history[\s\S]*Certifications/);
  assert.doesNotMatch(aung, /MMK|kyat|lakh|Studio hours/);
  assert.match(studio, /lakh MMK[\s\S]*US dollars/);
  assert.doesNotMatch(studio, /Work history|Keesong|Viabells|DKM|Machine Learning Engineer|aunghtetlinn\.yit|linkedin/i);
  assert.deepEqual(requests.map((r) => /to (Aung|the studio)\./.exec(r.body.toolConfig.tools[0].toolSpec.description)?.[1]), ['Aung', 'the studio']);
});

test("passes a visitor's message on and tells the model it was sent", async () => {
  const input = { name: ' Mya ', contact: 'mya@example.com', message: 'A shop website' };
  const thought = { reasoningContent: { redactedContent: 'dGhpbmtpbmc=' } };
  replies = [{ content: [thought, { toolUse: { toolUseId: 't1', name: 'send_message', input } }], stopReason: 'tool_use' }, text('Sent!')];
  const sent: Lead[] = [];
  assert.equal(await think(q({ sendLead: async (l) => void sent.push(l) })), 'Sent!');
  assert.deepEqual(sent, [{ ...input, name: 'Mya' }]);
  const [asked, answered] = requests[1].body.messages.slice(-2);
  assert.deepEqual(asked.content[0], thought);
  assert.equal(answered.content[0].toolResult.toolUseId, 't1');
  assert.match(answered.content[0].toolResult.content[0].text, /Sent\. Aung will reply/);
});

test('a chat tries a busy model again before it asks the backup', async () => {
  replies = ['busy', text('Hello!')];
  assert.equal(await think(q()), 'Hello!');
  assert.deepEqual(requests.map((r) => decodeURIComponent(r.path).split('/')[2]), ['global.amazon.ergo-1.0', 'global.amazon.ergo-1.0']);
});

test('on a call the backup answers soon when the model stays busy, without its thoughts', async () => {
  const input = { name: 'Mya', contact: 'mya@example.com', message: 'A shop website' };
  const thought = { reasoningContent: { redactedContent: 'dGhpbmtpbmc=' } };
  replies = [
    { content: [thought, { toolUse: { toolUseId: 't1', name: 'send_message', input } }], stopReason: 'tool_use' },
    'busy',
    'busy',
    'busy',
    text('<thinking>It was sent.</thinking>\n\nSent!'),
  ];
  let sent = 0;
  assert.equal(await think(q({ channel: 'call', sendLead: async () => void sent++ })), 'Sent!');
  assert.equal(sent, 1);
  assert.deepEqual(requests.map((r) => decodeURIComponent(r.path).split('/')[2]), [...Array(4).fill('global.amazon.ergo-1.0'), 'apac.amazon.nova-pro-v1:0']);
  assert.equal(JSON.stringify(requests[4].body.messages).includes('reasoningContent'), false);
  assert.equal(requests[4].body.messages.at(-2).content[0].toolUse.toolUseId, 't1');

  replies = ['busy', 'busy', 'busy', 'busy'];
  await assert.rejects(think(q({ channel: 'call' })), /Too many requests/);
});

test('an incomplete message is not sent, and the model is told', async () => {
  replies = [
    { content: [{ toolUse: { toolUseId: 't1', name: 'send_message', input: { name: 'Mya', message: 'hi' } } }], stopReason: 'tool_use' },
    text('How can Aung reach you?'),
  ];
  let sent = 0;
  assert.equal(await think(q({ sendLead: async () => void sent++ })), 'How can Aung reach you?');
  assert.equal(sent, 0);
  assert.equal(requests[1].body.messages.at(-1).content[0].toolResult.status, 'error');
});

test('a model that keeps calling the tool is stopped', async () => {
  const again = { content: [{ toolUse: { toolUseId: 't1', name: 'send_message', input: {} } }], stopReason: 'tool_use' };
  replies = [again, again, again, again, again, again];
  await assert.rejects(think(q()), /empty reply/);
  assert.equal(requests.length, 5);
});

test('a meeting is looked up, booked and confirmed in one go', async () => {
  const tool = (name: string, input: unknown) => ({ content: [{ toolUse: { toolUseId: name, name, input } }], stopReason: 'tool_use' });
  const booking = { start: '2026-12-29T15:00', name: 'Mya', email: 'mya@example.com', topic: 'A shop' };
  replies = [tool('free_times', { date: '2026-12-29', time_zone: 'Asia/Tokyo' }), tool('book_meeting', booking), text('Booked!')];
  const used: unknown[] = [];
  const answer = await think(
    q({
      freeTimes: async (date, tz) => (used.push([date, tz]), 'free: 15:00'),
      bookMeeting: async (input) => (used.push(input), 'The meeting is booked for Tuesday.'),
    }),
  );
  assert.equal(answer, 'Booked!');
  assert.deepEqual(used, [['2026-12-29', 'Asia/Tokyo'], booking]);
  assert.deepEqual(requests[0].body.toolConfig.tools.map((t: any) => t.toolSpec.name), ['send_message', 'free_times', 'book_meeting']);
  assert.match(requests[1].body.messages.at(-1).content[0].toolResult.content[0].text, /free: 15:00/);
});

test('a booked meeting is confirmed even when the model fails right after', async () => {
  replies = [{ content: [{ toolUse: { toolUseId: 't1', name: 'book_meeting', input: {} } }], stopReason: 'tool_use' }, 'busy', 'busy', 'busy', 'busy'];
  assert.equal(await think(q({ channel: 'call' })), 'The meeting is booked for Tuesday.');
});

test('an answer that only claims a meeting is booked never reaches the visitor', async () => {
  const claims = ['Thanks! The meeting is booked for tomorrow.', 'You’re booked with Aung.', 'You’re all set for 3:30 PM.', 'I have booked Lily’s meeting.', 'Your meeting is booked. If you can’t make it, reply to the invitation.', 'ဗုဒ္ဓဟူးနေ့ ၃၀ ရက် ၅ နာရီ သတ်မှတ်လိုက်ပါသည်။ Google က min@example.com သို့ ဖိတ်ကြားစာ ပေးပို့လျက်ရှိသည်။', 'The Google Meet invitation has been sent to you.', 'I’ll book Lily’s meeting for 3:30 pm.', 'ချိန်းပြီးပါပြီ။', 'တွေ့ဆုံမှုကို စီစဉ်ပေးပြီးပါပြီ။', '打ち合わせを予約しました。', '已为您预约。'];
  const fine = ['It is not booked yet. Is that right?', 'Shall I book it?', 'Shall I book it, with the invitation sent to a@b.co?', 'Once confirmed, I will book the meeting.', 'You can have up to two meetings; once both are booked, you have to wait.', 'You can book a meeting.', 'ဒီအချိန်နဲ့ ချိန်းပေးရမလား။', '予約してもよろしいですか。', '要预约吗？'];
  for (const claim of claims) {
    replies = [text(claim), text('Is that email right?')];
    assert.equal(await think(q()), 'Is that email right?', claim);
  }
  assert.match(requests[1].body.messages.at(-1).content[0].text, /book_meeting has not been called/);
  for (const line of fine) {
    replies = [text(line)];
    assert.equal(await think(q()), line);
  }
  // it insists
  replies = [text(claims[0]), text(claims[0])];
  assert.equal(await think(q()), 'It is not booked yet. Shall I book it now?');
  // it books after the warning
  replies = [text(claims[0]), { content: [{ toolUse: { toolUseId: 't1', name: 'book_meeting', input: {} } }], stopReason: 'tool_use' }, text(claims[0])];
  assert.equal(await think(q()), claims[0]);
  // a refusal may name what is booked already
  const no = 'I can’t book a third one: your two meetings are booked for Tuesday and Friday.';
  replies = [text(no)];
  assert.equal(await think(q({ meetings: ['Tuesday 15:00', 'Friday 9:00'] })), no);
  // after a first booking, only the code says what is booked
  requests = [];
  replies = [text(claims[0]), text(claims[0])];
  assert.equal(await think(q({ meetings: ['Tuesday 15:00', 'Friday 9:00'] })), 'Booked so far: Tuesday 15:00; Friday 9:00. Nothing else is booked yet.');
  assert.match(requests[1].body.messages.at(-1).content[0].text, /only this is booked: Tuesday 15:00; Friday 9:00\./);
  replies = [text(claims[0]), text(claims[0])];
  assert.match(await think(q({ meetings: ['Tuesday 15:00'], lang: 'my' })), /Tuesday 15:00 ဖြစ်ပါတယ်/);
});

test('an earlier booking is shown to the model with the tool call that made it', async () => {
  const input = { start: '2026-12-29T15:00', name: 'Mya', email: 'mya@example.com', topic: 'A shop' };
  replies = [text('Which day?')];
  await think(q({ turns: [{ role: 'user', text: 'yes' }, { role: 'assistant', text: 'It is booked.', booked: [{ input, result: 'booked!' }] }] }));
  const [, call, result, said] = requests[0].body.messages;
  assert.deepEqual([call.role, call.content[0].toolUse.name, call.content[0].toolUse.input], ['assistant', 'book_meeting', input]);
  assert.deepEqual([result.role, result.content[0].toolResult.content[0].text], ['user', 'booked!']);
  assert.equal(result.content[0].toolResult.toolUseId, call.content[0].toolUse.toolUseId);
  assert.deepEqual([said.role, said.content[0].text], ['assistant', 'It is booked.']);
});

test('a filtered answer becomes a polite sentence; an empty answer is an error', async () => {
  replies = [{ content: [], stopReason: 'content_filtered' }];
  assert.match(await think(q()), /can't help with that one.*Aung's work/);
  replies = [{ content: [], stopReason: 'content_filtered' }];
  assert.match(await think(q({ site: 'astrid' })), /Astrid studio/);
  replies = [{ content: [], stopReason: 'max_tokens' }];
  await assert.rejects(think(q()), /empty reply/);
});

test('a Burmese answer with a stray foreign word is written again, once', async () => {
  replies = [text('ပြော해주ပါလား။'), text('**ပြောပေးပါလား။**')];
  assert.equal(await think(q({ lang: 'my' })), 'ပြောပေးပါလား။');
  assert.match(requests[1].body.messages.at(-1).content[0].text, /해주/);

  requests = [];
  replies = [text('ပြော해주ပါလား။'), text('စာฝากပါ။')];
  assert.equal(await think(q({ lang: 'my' })), 'စာฝากပါ။');
  assert.equal(requests.length, 2);

  // the second try fails: the first answer still counts
  replies = [text('စာฝากပါ။'), 'busy', 'busy', 'busy', 'busy'];
  assert.equal(await think(q({ channel: 'call', lang: 'my' })), 'စာฝากပါ။');

  assert.deepEqual(strayWords('Next.js နဲ့ AWS (၂–၃ သိန်း) https://astrids.dev'), []);
  assert.deepEqual(strayWords('အခြေခံဆိုက်က ٥၅–85 ဒေါ်လာ'), ['٥']);
  assert.deepEqual(strayWords('アウンさんは'), []);
});

test('a chat answer has plain links and no Markdown', async () => {
  replies = [text('**Aung** is on [LinkedIn](https://linkedin.com/in/a). See [https://astrids.dev](https://astrids.dev)')];
  assert.equal(await think(q()), 'Aung is on LinkedIn (https://linkedin.com/in/a). See https://astrids.dev');
});

test('calls get spoken-style instructions and clean speech', async () => {
  replies = [text('**Aung** built:\n- Ringdove\n- Stemsong\nSee https://astrids.dev')];
  assert.equal(await think(q({ channel: 'call' })), 'Aung built: Ringdove Stemsong See astrids.dev');
  assert.match(requests[0].body.system[2].text, /phone call/);
});

test('the changing part of the prompt follows the language and channel', () => {
  const now = Date.parse('2026-12-27T13:05:00+06:30');
  const s = situation({ channel: 'chat', lang: 'my', leads: 1, tz: 'Asia/Yangon', meetings: [] }, now);
  assert.match(s, /Burmese/);
  assert.match(s, /already been sent/);
  assert.match(s, /In Myanmar it is now Sunday 27 December 2026, 1:05 pm\.\nThe visitor is in the same time zone/);
  const abroad = situation({ channel: 'call', lang: 'en', leads: 0, tz: 'Asia/Tokyo', meetings: ['Tuesday 15:00', 'Friday 9:00'] }, now);
  assert.match(abroad, /Asia\/Tokyo, where it is now Sunday 27 December 2026, 3:35 pm/);
  assert.match(abroad, /Booked in this conversation so far: Tuesday 15:00; Friday 9:00\. Nothing else is booked/);
  assert.match(situation({ channel: 'chat', lang: 'en', leads: 0, tz: '', meetings: [] }, now), /ask which city/);
  assert.equal(forSpeech('1. One\n2. Two'), 'One Two');
});
