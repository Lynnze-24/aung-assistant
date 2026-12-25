import { bedrockBrain, type Channel, type Site } from '../lambda/src/brain';

/*
 * Asks the model on Amazon Bedrock one question, with the same instructions the live assistant uses:
 *   AWS_PROFILE=aung-assistant AWS_REGION=ap-southeast-1 npm run ask -- "What does Aung do?"
 * Add --call for a spoken answer, --astrid for the studio website, --lang=my for a page in Burmese. Messages are printed, not emailed.
 */

const args = process.argv.slice(2);
const has = (flag: string) => args.includes(flag);
const text = args.filter((a) => !a.startsWith('--')).join(' ') || 'What does Aung do?';

const think = bedrockBrain(process.env.MODEL_ID ?? 'global.amazon.ergo-1.0', 'apac.amazon.nova-pro-v1:0');
const started = Date.now();
const reply = await think({
  text,
  site: (has('--astrid') ? 'astrid' : 'portfolio') satisfies Site,
  channel: (has('--call') ? 'call' : 'chat') satisfies Channel,
  lang: args.find((a) => a.startsWith('--lang='))?.slice(7) ?? 'en',
  turns: [],
  leads: 0,
  sendLead: async (lead) => console.log('would email:', lead),
});
console.log(`${reply}\n\n(${((Date.now() - started) / 1000).toFixed(1)} s)`);
