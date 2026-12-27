import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

/** What book_meeting was given and what it answered. */
export type Booked = { input: Record<string, unknown>; result: string };
/** `booked`: the meetings made for this answer */
export type Turn = { role: 'user' | 'assistant'; text: string; booked?: Booked[] };

export type Session = {
  turns: Turn[];
  /** ms; when the conversation began (used to end long calls) */
  startedAt: number;
  /** messages already passed on to Aung in this conversation */
  leads: number;
  /** the time zone the visitor named, when it is not the browser's */
  tz?: string;
  /** the meetings booked in this conversation, in words */
  meetings?: string[];
};

export type Call = { contactId: string };

export interface Store {
  getSession(id: string): Promise<Session | undefined>;
  putSession(id: string, session: Session): Promise<void>;
  getCall(id: string): Promise<Call | undefined>;
  putCall(id: string, call: Call): Promise<void>;
  /** Adds one to a counter. False when the counter had already reached its limit. */
  take(counter: string, limit: number, keepDays: number): Promise<boolean>;
}

const DAY = 86_400;
const inDays = (days: number) => Math.floor(Date.now() / 1000) + days * DAY;

export function dynamoStore(table: string, keepDays: number): Store {
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  const get = async <T>(pk: string) => {
    const { Item } = await db.send(new GetCommand({ TableName: table, Key: { pk } }));
    return Item?.data as T | undefined;
  };
  const put = async (pk: string, data: unknown, days: number) => {
    await db.send(new PutCommand({ TableName: table, Item: { pk, data, expiresAt: inDays(days) } }));
  };

  return {
    getSession: (id) => get<Session>(`session#${id}`),
    putSession: (id, session) => put(`session#${id}`, session, keepDays),
    getCall: (id) => get<Call>(`call#${id}`),
    putCall: (id, call) => put(`call#${id}`, call, 1),
    async take(counter, limit, days) {
      if (limit <= 0) return false;
      try {
        await db.send(
          new UpdateCommand({
            TableName: table,
            Key: { pk: `count#${counter}` },
            UpdateExpression: 'ADD n :one SET expiresAt = :exp',
            ConditionExpression: 'attribute_not_exists(n) OR n < :limit',
            ExpressionAttributeValues: { ':one': 1, ':limit': limit, ':exp': inDays(days) },
          }),
        );
        return true;
      } catch (e) {
        if (e instanceof ConditionalCheckFailedException) return false;
        throw e;
      }
    },
  };
}

export type Caps = { daily: number; monthly: number };

/** Counts one use against the day's and the month's limit, so spending has a ceiling. */
export async function takeWithinCaps(store: Store, kind: 'chat' | 'call', caps: Caps, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  return (await store.take(`${kind}#${day}`, caps.daily, 3)) && (await store.take(`${kind}#${month}`, caps.monthly, 40));
}
