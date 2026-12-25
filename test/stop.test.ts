import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStop, reasonFor } from '../lambda/src/stop';

function setup(broken: string[] = []) {
  const off: string[] = [];
  const mails: string[] = [];
  const stop = createStop({
    functions: ['api', 'agent'],
    switchOff: async (name) => {
      if (broken.includes(name)) throw new Error('AWS said no');
      off.push(name);
    },
    tell: async (subject) => void mails.push(subject),
  });
  return { stop, off, mails };
}

test('switches off the website entrance and the assistant, and says so', async () => {
  const { stop, off, mails } = setup();
  await stop();
  assert.deepEqual(off, ['api', 'agent']);
  assert.deepEqual(mails, ['Your website assistant was switched off']);
});

test('one part failing does not keep the other running, and AWS is asked to try again', async () => {
  const { stop, off, mails } = setup(['api']);
  await assert.rejects(stop(), /still running: api/);
  assert.deepEqual(off, ['agent']);
  assert.match(mails[0], /^URGENT/);
});

test('the email says why', () => {
  const budget = (name: string) => ({ Records: [{ Sns: { Message: `AWS Budget Notification\nBudget Name: ${name}\nBudget Type: Cost` } }] });
  assert.match(reasonFor(budget('aung-assistant-card')), /do not cover/);
  assert.match(reasonFor(budget('aung-assistant-credits')), /are used/);
  assert.match(reasonFor({ reason: 'credits-end' }), /expire/);
  assert.match(reasonFor({}), /by hand/);
  assert.match(reasonFor(undefined), /by hand/);
});

test('email subjects fit what SNS allows', async () => {
  for (const broken of [[], ['api', 'agent']]) {
    const { stop, mails } = setup(broken);
    await stop().catch(() => {});
    assert.match(mails[0], /^[\x20-\x7e]{1,99}$/);
  }
});
