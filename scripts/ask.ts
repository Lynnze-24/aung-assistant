import type { LexV2Event } from 'aws-lambda';
import { bedrockBrain } from '../lambda/src/brain';
import { createFulfil } from '../lambda/src/fulfil';
import { memoryCalendar, memoryStore } from '../test/helpers';

/*
 * Talks to the model on Amazon Bedrock with the same code the live assistant uses, one argument per message:
 *   AWS_PROFILE=aung-assistant AWS_REGION=ap-southeast-1 npm run ask -- "Can I meet Aung on Tuesday?" "3 pm is fine"
 * Add --call for spoken answers, --astrid for the studio website, --lang=my for a page in Burmese, --tz=Asia/Tokyo for
 * a visitor there. The calendar is a stand-in, and messages are printed, not emailed.
 */

const args = process.argv.slice(2);
const has = (flag: string) => args.includes(flag);
const value = (flag: string, otherwise: string) => args.find((a) => a.startsWith(`${flag}=`))?.slice(flag.length + 1) ?? otherwise;
const lines = args.filter((a) => !a.startsWith('--'));

const brain = bedrockBrain(process.env.MODEL_ID ?? 'global.amazon.ergo-1.0', 'apac.amazon.nova-pro-v1:0');
const show = async (tool: string, input: unknown, result: Promise<string>) => {
  console.log(`   [${tool}] ${JSON.stringify(input)}\n   -> ${await result.catch((e: Error) => `error: ${e.message}`)}`);
  return result;
};
const { calendar, booked } = memoryCalendar();
const fulfil = createFulfil({
  store: memoryStore().store,
  think: (q) =>
    brain({
      ...q,
      freeTimes: (date, tz, signal) => show('free_times', { date, tz }, q.freeTimes(date, tz, signal)),
      bookMeeting: (input, signal) => show('book_meeting', input, q.bookMeeting(input, signal)),
    }),
  notify: async (lead) => console.log('   [would email]', JSON.stringify(lead)),
  calendar,
  notifyMeeting: async () => {},
  meetingsPerDay: 9,
  callCaps: { daily: 9, monthly: 9 },
  maxCallSeconds: 3600,
});

const sessionAttributes = {
  site: has('--astrid') ? 'astrid' : 'portfolio',
  channel: has('--call') ? 'call' : 'chat',
  lang: value('--lang', 'en'),
  tz: value('--tz', 'Asia/Yangon'),
  callId: 'trial',
};

for (const text of lines.length ? lines : ['What does Aung do?']) {
  const started = Date.now();
  const event = { sessionId: 'trial', inputTranscript: text, sessionState: { sessionAttributes, intent: { name: 'FallbackIntent', state: 'ReadyForFulfillment', slots: {} } } };
  const { messages } = await fulfil(event as unknown as LexV2Event);
  const reply = (messages ?? []).map((m) => ('content' in m ? m.content : '')).join('');
  console.log(`> ${text}\n${reply}\n   (${((Date.now() - started) / 1000).toFixed(1)} s)`);
}
console.log(`meetings booked: ${booked.length}`);
