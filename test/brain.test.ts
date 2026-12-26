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

test('on a call the backup answers at once when the model is busy, without its thoughts', async () => {
  const input = { name: 'Mya', contact: 'mya@example.com', message: 'A shop website' };
  const thought = { reasoningContent: { redactedContent: 'dGhpbmtpbmc=' } };
  replies = [
    { content: [thought, { toolUse: { toolUseId: 't1', name: 'send_message', input } }], stopReason: 'tool_use' },
    'busy',
    text('<thinking>It was sent.</thinking>\n\nSent!'),
  ];
  let sent = 0;
  assert.equal(await think(q({ channel: 'call', sendLead: async () => void sent++ })), 'Sent!');
  assert.equal(sent, 1);
  assert.deepEqual(requests.map((r) => decodeURIComponent(r.path).split('/')[2]), ['global.amazon.ergo-1.0', 'global.amazon.ergo-1.0', 'apac.amazon.nova-pro-v1:0']);
  assert.equal(JSON.stringify(requests[2].body.messages).includes('reasoningContent'), false);
  assert.equal(requests[2].body.messages.at(-2).content[0].toolUse.toolUseId, 't1');

  replies = ['busy', 'busy'];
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
  replies = [again, again, again, again];
  await assert.rejects(think(q()), /empty reply/);
  assert.equal(requests.length, 3);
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
  replies = [text('စာฝากပါ။'), 'busy', 'busy'];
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
  const s = situation({ channel: 'chat', lang: 'my', leads: 1 }, '2026-12-25');
  assert.match(s, /Burmese/);
  assert.match(s, /already been sent/);
  assert.equal(forSpeech('1. One\n2. Two'), 'One Two');
});
