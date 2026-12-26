import type { LexV2Event, LexV2Result } from 'aws-lambda';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { bedrockBrain, type Channel, type Lead, type Site, type Think } from './brain';
import { dynamoStore, takeWithinCaps, type Caps, type Session, type Store } from './store';

/*
 * Lex calls this for every turn of a chat or a call. Lex turns speech into text and back; what to say is
 * decided here.
 */

/** A conversation sends the model at most this many earlier turns. */
const MAX_TURNS = 16;
const MAX_LEADS = 2;
/** Lex accepts at most 1,024 characters in one message, and a handful of messages. */
const CHUNK = 1000;
const MAX_CHUNKS = 5;

const SAY = {
  bye: 'Thanks for calling. Have a great day. Goodbye!',
  still: {
    portfolio: "Are you still there? You can ask about Aung's work, or leave a message.",
    astrid: 'Are you still there? You can ask about the studio, its work or prices, or leave a message.',
  },
  silence: "I can't hear anything, so I'll hang up now. Please call again any time. Goodbye!",
  timeUp: "We've reached the time limit for one call. You can call again, or send a message from the website. Goodbye!",
  full: 'Sorry, the assistant has reached its call limit for now. Please send a message from the website instead. Goodbye!',
  trouble: "Sorry, I'm having trouble answering right now. Please try once more, or use the contact form on the website.",
};

export type FulfilDeps = {
  store: Store;
  think: Think;
  notify: (lead: Lead, from: { site: Site; channel: Channel }) => Promise<void>;
  callCaps: Caps;
  maxCallSeconds: number;
  now?: () => number;
};

/** Splits at a line break or a space. The pieces join back into the same text. */
export function chunks(text: string, size = CHUNK) {
  const out: string[] = [];
  let rest = text;
  while (rest.length > size && out.length < MAX_CHUNKS - 1) {
    const cut = Math.max(rest.lastIndexOf('\n', size - 1), rest.lastIndexOf(' ', size - 1));
    const end = cut > size / 2 ? cut + 1 : size;
    out.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  out.push(rest.slice(0, size));
  return out;
}

export function createFulfil(deps: FulfilDeps) {
  const now = deps.now ?? Date.now;

  return async (event: LexV2Event): Promise<LexV2Result> => {
    const attrs: Record<string, string> = { ...event.sessionState.sessionAttributes };
    const channel: Channel = attrs.channel === 'chat' ? 'chat' : 'call';
    const site: Site = attrs.site === 'astrid' ? 'astrid' : 'portfolio';
    const text = (event.inputTranscript ?? '').trim();

    const messages = (say: string) => chunks(say).map((content) => ({ contentType: 'PlainText' as const, content }));
    const listen = (say: string): LexV2Result => ({
      sessionState: { sessionAttributes: attrs, dialogAction: { type: 'ElicitIntent' } },
      messages: messages(say),
    });
    const hangUp = (say: string): LexV2Result => ({
      sessionState: {
        sessionAttributes: attrs,
        dialogAction: { type: 'Close' },
        intent: { ...event.sessionState.intent, state: 'Fulfilled' },
      },
      messages: messages(say),
    });

    const known = await deps.store.getSession(event.sessionId);
    const session: Session = known ?? { turns: [], startedAt: now(), leads: 0 };

    if (channel === 'call') {
      if (!known) {
        // browser calls were counted when the website started them; calls to a phone number arrive here first
        if (!attrs.callId && !(await takeWithinCaps(deps.store, 'call', deps.callCaps, new Date(now())))) return hangUp(SAY.full);
        await deps.store.putSession(event.sessionId, session);
      }
      if (now() - session.startedAt > deps.maxCallSeconds * 1000) return hangUp(SAY.timeUp);
      if (!text) {
        if (attrs.silent === '1') return hangUp(SAY.silence);
        attrs.silent = '1';
        return listen(SAY.still[site]);
      }
      attrs.silent = '0';
      // Lex can hear a goodbye in a longer sentence ("that's all I know about Astrid"), so only short ones count
      if (event.sessionState.intent.name === 'Goodbye' && text.split(/\s+/).length <= 6) return hangUp(SAY.bye);
    }
    if (!text) return listen(SAY.still[site]);

    let reply: string;
    try {
      reply = await deps.think({
        site,
        channel,
        lang: attrs.lang || 'en',
        turns: session.turns,
        text,
        leads: session.leads,
        sendLead: async (lead) => {
          if (session.leads >= MAX_LEADS) throw new Error('Not sent: this conversation has already sent its messages. Suggest the contact form instead.');
          await deps.notify(lead, { site, channel });
          session.leads += 1;
        },
      });
    } catch (e) {
      console.error('answer failed', e instanceof Error ? `${e.name}: ${e.message}` : e);
      // a message may have gone out before the failure, so keep the count
      if (session.leads) await deps.store.putSession(event.sessionId, session);
      attrs.trouble = '1';
      return listen(SAY.trouble);
    }

    delete attrs.trouble;
    session.turns = [...session.turns, { role: 'user' as const, text }, { role: 'assistant' as const, text: reply }].slice(-MAX_TURNS);
    await deps.store.putSession(event.sessionId, session);
    return listen(reply);
  };
}

/** SNS subjects must be short, plain ASCII and one line. */
export const subjectFor = (lead: Lead, site: Site) =>
  `New inquiry from ${lead.name.replace(/[^\x20-\x7e]+/g, ' ').trim() || 'a visitor'} (${site})`.replace(/\s+/g, ' ').slice(0, 99);

function snsNotify(topicArn: string): FulfilDeps['notify'] {
  const sns = new SNSClient({});
  return async (lead, from) => {
    const where = `${from.site === 'astrid' ? 'astrids.dev' : 'the portfolio'}, by ${from.channel === 'call' ? 'voice call' : 'text chat'}`;
    await sns.send(
      new PublishCommand({
        TopicArn: topicArn,
        Subject: subjectFor(lead, from.site),
        Message: `Name: ${lead.name}\nContact: ${lead.contact}\nFrom: ${where}\n\n${lead.message}\n\nThe assistant took this message. Reply to the contact above, not to this email.`,
      }),
    );
  };
}

let live: ReturnType<typeof createFulfil> | undefined;

export const handler = (event: LexV2Event) => {
  const env = process.env as Record<string, string>;
  live ??= createFulfil({
    store: dynamoStore(env.TABLE, Number(env.KEEP_DAYS)),
    think: bedrockBrain(env.MODEL_ID, env.BACKUP_MODEL_ID),
    notify: snsNotify(env.TOPIC_ARN),
    callCaps: { daily: Number(env.CALLS_PER_DAY), monthly: Number(env.CALLS_PER_MONTH) },
    maxCallSeconds: Number(env.MAX_CALL_SECONDS),
  });
  return live(event);
};
