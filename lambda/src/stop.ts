import { LambdaClient, PutFunctionConcurrencyCommand } from '@aws-sdk/client-lambda';
import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';

/*
 * The safety stop. AWS Budgets calls this when a charge would reach the card or when most of the credits are
 * used, and a schedule calls it shortly before the credits expire.
 * A function that may run zero copies can't start, so chats, new calls and the AI model all stop.
 * It stays that way until someone runs `terraform apply`.
 */

export interface StopDeps {
  /** what to switch off, most important first */
  functions: string[];
  switchOff(name: string): Promise<unknown>;
  tell(subject: string, text: string): Promise<unknown>;
}

/** The budget's name is in the message AWS sends; the schedule sends its own reason. */
export function reasonFor(event: unknown) {
  const text = JSON.stringify(event) ?? '';
  if (text.includes('credits-end')) return 'Your free AWS credits are about to expire.';
  if (text.includes('aung-assistant-credits')) return 'Most of your free AWS credits are used.';
  if (text.includes('aung-assistant-card')) return 'AWS reported a charge that your free credits do not cover.';
  return 'The safety stop was started by hand.';
}

export function createStop(deps: StopDeps) {
  return async (event?: unknown) => {
    const reason = reasonFor(event);
    // one failure must not keep the others running
    const results = await Promise.allSettled(deps.functions.map((name) => deps.switchOff(name)));
    const failed = deps.functions.filter((_, i) => results[i].status === 'rejected');

    const told = deps.tell(
      failed.length ? 'URGENT: your website assistant could not be switched off' : 'Your website assistant was switched off',
      failed.length
        ? `${reason} These parts are still running: ${failed.join(', ')}.\n\nAWS will try again. To stop them yourself, open AWS Lambda, choose each one, then "Throttle".`
        : `${reason} The chat and calls on your websites were switched off, so that nothing is charged to your card.\n\nNothing was deleted. To switch it on again, run "terraform plan" and "terraform apply" in the infra folder.`,
    );

    // failing makes AWS run this again
    if (failed.length) {
      await told.catch(() => {});
      throw new Error(`still running: ${failed.join(', ')}`);
    }
    await told;
  };
}

function live() {
  const lambda = new LambdaClient({});
  const sns = new SNSClient({});
  return createStop({
    functions: process.env.STOP_FUNCTIONS!.split(','),
    switchOff: (FunctionName) => lambda.send(new PutFunctionConcurrencyCommand({ FunctionName, ReservedConcurrentExecutions: 0 })),
    tell: (Subject, Message) => sns.send(new PublishCommand({ TopicArn: process.env.TOPIC_ARN, Subject, Message })),
  });
}

let stop: ReturnType<typeof createStop> | undefined;
export const handler = (event: unknown) => (stop ??= live())(event);
