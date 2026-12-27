import type { LexV2Event, LexV2Result } from 'aws-lambda';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { bedrockBrain, type Channel, type Lead, type Site, type Think } from './brain';
import { bookMeeting, checkMeeting, freeTimes, googleCalendar, NotBooked, sayTime, sayTimes, zone, type Calendar, type Meeting } from './meetings';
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
    portfolio: "Are you still there? You can ask about Aung's work, leave a message or book a meeting.",
    astrid: 'Are you still there? You can ask about the studio, its work or prices, leave a message or book a meeting.',
  },
  silence: "I can't hear anything, so I'll hang up now. Please call again any time. Goodbye!",
  timeUp: "We've reached the time limit for one call. You can call again, or send a message from the website. Goodbye!",
  full: 'Sorry, the assistant has reached its call limit for now. Please send a message from the website instead. Goodbye!',
  trouble: "Sorry, I'm having trouble answering right now. Please try once more, or use the contact form on the website.",
};

type From = { site: Site; channel: Channel };

export type FulfilDeps = {
  store: Store;
  think: Think;
  notify: (lead: Lead, from: From) => Promise<void>;
  calendar: Calendar;
  /** tells Aung about a meeting that was booked */
  notifyMeeting: (meeting: Meeting, from: From) => Promise<void>;
  /** so nobody can fill the calendar, or have Google email strangers all day */
  meetingsPerDay: number;
  callCaps: Caps;
  maxCallSeconds: number;
  now?: () => number;
};

const HOSTS: Record<Site, string> = { portfolio: 'aunghtetlinn.astrids.dev', astrid: 'astrids.dev' };

/** What a visitor should change goes to the model as it is. Anything else is our trouble: it is logged, and the model gets advice. */
const orAdvise = (advice: string) => (e: unknown) => {
  if (e instanceof NotBooked) throw e;
  console.error('calendar failed', e instanceof Error ? `${e.name}: ${e.message}` : e);
  throw new Error(advice);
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
        tz: session.tz || zone(attrs.tz),
        meeting: session.meeting,
        freeTimes: (date, tz, signal) => {
          if (tz) session.tz = tz;
          return freeTimes(deps.calendar, date, session.tz || zone(attrs.tz), now(), signal).catch(
            orAdvise("The calendar can't be read right now. Offer to pass on a message with the times that suit them."),
          );
        },
        bookMeeting: async (input, signal) => {
          if (session.meeting) throw new NotBooked('Not booked: this conversation has already booked a meeting.');
          const tz = session.tz || zone(attrs.tz);
          const meeting = checkMeeting(input, tz, now());
          if (!(await deps.store.take(`meeting#${new Date(now()).toISOString().slice(0, 10)}`, deps.meetingsPerDay, 3)))
            throw new NotBooked('Not booked: no more meetings can be booked today. Offer to pass on a message instead.');
          await bookMeeting(deps.calendar, meeting, tz, HOSTS[site], signal).catch(
            orAdvise("The calendar didn't answer, so it is not certain that the meeting is booked. Call book_meeting once more with the same details: the same meeting is never booked twice."),
          );
          session.meeting = `${sayTimes(meeting.start, tz)}, invitation to ${meeting.email}`;
          await deps.notifyMeeting(meeting, { site, channel }).catch((e) => console.error('meeting email failed', e instanceof Error ? e.message : e));
          return `The meeting is booked for ${sayTimes(meeting.start, tz)}. Google is emailing the invitation with the Google Meet link to ${meeting.email}.`;
        },
      });
    } catch (e) {
      console.error('answer failed', e instanceof Error ? `${e.name}: ${e.message}` : e);
      // a message or a booking may have gone out before the failure, so remember it
      if (session.leads || session.meeting) await deps.store.putSession(event.sessionId, session);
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
const ascii = (s: string) => s.replace(/[^\x20-\x7e]+/g, ' ').replace(/\s+/g, ' ').trim();
const who = (name: string) => ascii(name) || 'a visitor';
export const subjectFor = (lead: Lead, site: Site) => ascii(`New inquiry from ${who(lead.name)} (${site})`).slice(0, 99);

function emails(topicArn: string): Pick<FulfilDeps, 'notify' | 'notifyMeeting'> {
  const sns = new SNSClient({});
  const send = (Subject: string, Message: string) => sns.send(new PublishCommand({ TopicArn: topicArn, Subject, Message }));
  const where = (from: From) => `${HOSTS[from.site]}, by ${from.channel === 'call' ? 'voice call' : 'text chat'}`;
  return {
    async notify(lead, from) {
      await send(
        subjectFor(lead, from.site),
        `Name: ${lead.name}\nContact: ${lead.contact}\nFrom: ${where(from)}\n\n${lead.message}\n\nThe assistant took this message. Reply to the contact above, not to this email.`,
      );
    },
    async notifyMeeting(m, from) {
      const when = sayTime(m.start, 'Asia/Yangon');
      await send(
        ascii(`Meeting booked: ${when}, ${who(m.name)}`).slice(0, 99),
        `When: ${when} Myanmar time, 30 minutes\nName: ${m.name}\nEmail: ${m.email}\nFrom: ${where(from)}\n\n${m.topic}\n\nThe meeting and its Google Meet link are in your Google Calendar. To cancel, delete it there and choose Send, so that Google tells the visitor.`,
      );
    },
  };
}

let live: ReturnType<typeof createFulfil> | undefined;

export const handler = (event: LexV2Event) => {
  const env = process.env as Record<string, string>;
  live ??= createFulfil({
    store: dynamoStore(env.TABLE, Number(env.KEEP_DAYS)),
    think: bedrockBrain(env.MODEL_ID, env.BACKUP_MODEL_ID),
    ...emails(env.TOPIC_ARN),
    calendar: googleCalendar(env.CALENDAR_PARAMETER),
    meetingsPerDay: Number(env.MEETINGS_PER_DAY),
    callCaps: { daily: Number(env.CALLS_PER_DAY), monthly: Number(env.CALLS_PER_MONTH) },
    maxCallSeconds: Number(env.MAX_CALL_SECONDS),
  });
  return live(event);
};
