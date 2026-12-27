import { createHash, randomUUID } from 'node:crypto';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { ConnectClient, StartWebRTCContactCommand, StopContactCommand } from '@aws-sdk/client-connect';
import { LexRuntimeV2Client, RecognizeTextCommand } from '@aws-sdk/client-lex-runtime-v2';
import { zone } from './meetings';
import { dynamoStore, takeWithinCaps, type Caps, type Store } from './store';

/* The websites talk to this. Chat goes to the Lex bot; calls start in Amazon Connect, which uses the same bot. */

/** Lex takes at most 1,024 characters in one text request. */
const MAX_TEXT = 1000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LANGS = ['en', 'my', 'ja', 'zh'];

export type ApiDeps = {
  store: Store;
  /** Sends one line of text to the bot and returns its answer. */
  ask: (sessionId: string, text: string, attrs: Record<string, string>) => Promise<{ reply: string; trouble: boolean }>;
  startCall: (attrs: Record<string, string>) => Promise<{ contactId: string; meeting: unknown; attendee: unknown }>;
  stopCall: (contactId: string) => Promise<void>;
  origins: string[];
  chatCaps: Caps;
  callCaps: Caps;
  perVisitor: { chat: number; call: number };
  maxCallSeconds: number;
  phoneNumber: string;
};

const json = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});
const fail = (status: number, error: 'bad_request' | 'not_allowed' | 'too_many' | 'full' | 'unavailable') => json(status, { error });

function parse(event: APIGatewayProxyEventV2): Record<string, unknown> | undefined {
  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : (event.body ?? '');
  if (raw.length > 6000) return undefined;
  try {
    const body: unknown = JSON.parse(raw || '{}');
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export function createApi(deps: ApiDeps) {
  /** Per visitor and day. Only a hash that changes daily is stored, never the address. */
  const visitorMay = (kind: 'chat' | 'call', ip: string) => {
    const day = new Date().toISOString().slice(0, 10);
    const who = createHash('sha256').update(`${day}|${ip}`).digest('hex').slice(0, 24);
    return deps.store.take(`${kind}#${day}#${who}`, deps.perVisitor[kind], 2);
  };

  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const route = event.routeKey;
    if (route === 'GET /config') return json(200, { phoneNumber: deps.phoneNumber || null, maxCallSeconds: deps.maxCallSeconds });

    if (!deps.origins.includes(event.headers.origin ?? '')) return fail(403, 'not_allowed');
    const body = parse(event);
    if (!body) return fail(400, 'bad_request');

    const ip = event.requestContext.http.sourceIp;
    const attrs = {
      site: body.site === 'astrid' ? 'astrid' : 'portfolio',
      lang: LANGS.includes(body.lang as string) ? (body.lang as string) : 'en',
      tz: zone(body.tz),
    };

    try {
      if (route === 'POST /chat') {
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text || text.length > MAX_TEXT) return fail(400, 'bad_request');
        if (body.sessionId !== undefined && !(typeof body.sessionId === 'string' && UUID.test(body.sessionId))) return fail(400, 'bad_request');
        if (!(await visitorMay('chat', ip))) return fail(429, 'too_many');
        if (!(await takeWithinCaps(deps.store, 'chat', deps.chatCaps))) return fail(429, 'full');

        const sessionId = (body.sessionId as string | undefined) ?? randomUUID();
        const { reply, trouble } = await deps.ask(sessionId, text, { ...attrs, channel: 'chat' });
        return trouble || !reply ? fail(503, 'unavailable') : json(200, { sessionId, reply });
      }

      if (route === 'POST /call') {
        if (!(await visitorMay('call', ip))) return fail(429, 'too_many');
        if (!(await takeWithinCaps(deps.store, 'call', deps.callCaps))) return fail(429, 'full');
        const callId = randomUUID();
        const { contactId, meeting, attendee } = await deps.startCall({ ...attrs, callId });
        await deps.store.putCall(callId, { contactId });
        return json(200, { callId, meeting, attendee, maxCallSeconds: deps.maxCallSeconds });
      }

      if (route === 'POST /call/end') {
        if (typeof body.callId !== 'string' || !UUID.test(body.callId)) return fail(400, 'bad_request');
        const call = await deps.store.getCall(body.callId);
        if (call) await deps.stopCall(call.contactId);
        return json(200, { ok: true });
      }
    } catch (e) {
      console.error(route, 'failed', e instanceof Error ? `${e.name}: ${e.message}` : e);
      return fail(503, 'unavailable');
    }
    return json(404, { error: 'not_found' });
  };
}

function liveDeps(): ApiDeps {
  const env = process.env as Record<string, string>;
  const lex = new LexRuntimeV2Client({});
  const connect = new ConnectClient({});
  return {
    store: dynamoStore(env.TABLE, Number(env.KEEP_DAYS)),
    async ask(sessionId, text, sessionAttributes) {
      const res = await lex.send(
        new RecognizeTextCommand({
          botId: env.BOT_ID,
          botAliasId: env.BOT_ALIAS_ID,
          localeId: 'en_US',
          sessionId,
          text,
          sessionState: { sessionAttributes },
        }),
      );
      return {
        reply: (res.messages ?? []).map((m) => m.content ?? '').join(''),
        trouble: res.sessionState?.sessionAttributes?.trouble === '1',
      };
    },
    async startCall(Attributes) {
      const res = await connect.send(
        new StartWebRTCContactCommand({
          InstanceId: env.CONNECT_INSTANCE_ID,
          ContactFlowId: env.CONTACT_FLOW_ID,
          ParticipantDetails: { DisplayName: 'Website visitor' },
          Attributes,
          ClientToken: Attributes.callId,
        }),
      );
      const { Meeting: meeting, Attendee: attendee } = res.ConnectionData ?? {};
      if (!res.ContactId || !meeting || !attendee) throw new Error('Connect returned no connection data');
      return { contactId: res.ContactId, meeting, attendee };
    },
    async stopCall(ContactId) {
      try {
        await connect.send(new StopContactCommand({ InstanceId: env.CONNECT_INSTANCE_ID, ContactId }));
      } catch (e) {
        // the call had already ended
        if (!(e instanceof Error && ['ContactNotFoundException', 'ResourceNotFoundException', 'InvalidRequestException'].includes(e.name))) throw e;
      }
    },
    origins: env.ALLOWED_ORIGINS.split(','),
    chatCaps: { daily: Number(env.CHATS_PER_DAY), monthly: Number(env.CHATS_PER_MONTH) },
    callCaps: { daily: Number(env.CALLS_PER_DAY), monthly: Number(env.CALLS_PER_MONTH) },
    perVisitor: { chat: Number(env.CHATS_PER_VISITOR), call: Number(env.CALLS_PER_VISITOR) },
    maxCallSeconds: Number(env.MAX_CALL_SECONDS),
    phoneNumber: env.PHONE_NUMBER ?? '',
  };
}

let live: ReturnType<typeof createApi> | undefined;
export const handler = (event: APIGatewayProxyEventV2) => (live ??= createApi(liveDeps()))(event);
