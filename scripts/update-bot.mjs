import { CloudControlClient, UpdateResourceCommand, waitUntilResourceRequestSuccess } from '@aws-sdk/client-cloudcontrol';

/*
 * Changes the Lex bot. Terraform runs this when the bot's definition in infra/lex.tf changes.
 * AWS accepts new languages and phrases only as a whole ("add"), but Terraform's provider sends the single fields that
 * differ, which AWS refuses. So this sends every part of the definition, and waits until the bot is built.
 */
const { BOT_ID, BOT } = process.env;
const patch = Object.entries(JSON.parse(BOT)).map(([name, value]) => ({ op: 'add', path: `/${name}`, value }));

const client = new CloudControlClient({});
const { ProgressEvent } = await client.send(
  new UpdateResourceCommand({ TypeName: 'AWS::Lex::Bot', Identifier: BOT_ID, PatchDocument: JSON.stringify(patch) }),
);
await waitUntilResourceRequestSuccess({ client, maxWaitTime: 600, minDelay: 5, maxDelay: 10 }, { RequestToken: ProgressEvent.RequestToken });
console.log('The bot is changed and built.');
