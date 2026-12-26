import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-expect-error plain JavaScript, so the pipeline can run it without a build
import { problems } from '../scripts/check-plan.mjs';
// @ts-expect-error plain JavaScript
import { appSpec, release } from '../scripts/release.mjs';

const change = (address: string, actions: string[], before: object = {}) => ({ address, mode: 'managed', change: { actions, before } });

test('the pipeline may ship code, a new bot version and the call flow', () => {
  const resource_changes = [
    change('aws_lambda_function.agent', ['update'], { reserved_concurrent_executions: -1 }),
    change('terraform_data.bot', ['create', 'delete']),
    change('aws_cloudcontrolapi_resource.bot_version', ['create', 'delete']),
    change('aws_connect_contact_flow.this["browser"]', ['update']),
    change('aws_iam_role.function["api"]', ['no-op']),
    { ...change('data.archive_file.function["api"]', ['read']), mode: 'data' },
  ];
  assert.deepEqual(problems({ resource_changes }), []);
});

test('it may not touch permissions, budgets, data or the safety stop, or delete a function', () => {
  const refused = [
    change('aws_iam_role_policy.agent', ['update']),
    change('aws_budgets_budget.card', ['delete']),
    change('aws_dynamodb_table.store', ['delete', 'create']),
    change('aws_lambda_function.stop', ['update']),
    change('aws_lambda_function.api', ['delete', 'create']),
    change('aws_lambda_function.new', ['create']),
    change('aws_cloudcontrolapi_resource.bot', ['delete', 'create']),
  ];
  assert.equal(problems({ resource_changes: refused }).length, refused.length);
});

test('it never switches the assistant on again after the safety stop', () => {
  const found = problems({ resource_changes: [change('aws_lambda_function.api', ['update'], { reserved_concurrent_executions: 0 })] });
  assert.match(found[0], /safety stop/);
});

const releases = { agent: { function: 'aung-assistant-agent', version: '4' }, api: { function: 'aung-assistant-api', version: '7' } };

test('only a function with a new version is deployed', async () => {
  const deployed: string[][] = [];
  await release(releases, {
    log: () => {},
    liveVersion: async (name: string) => (name === 'aung-assistant-agent' ? '3' : '7'),
    deploy: async (...args: string[]) => deployed.push(args),
  });
  assert.deepEqual(deployed, [['agent', appSpec('aung-assistant-agent', '3', '4')]]);
  const [resource] = JSON.parse(deployed[0][1]).Resources;
  assert.deepEqual(resource['aung-assistant-agent'].Properties, { Name: 'aung-assistant-agent', Alias: 'live', CurrentVersion: '3', TargetVersion: '4' });
});

test('a version that was taken back fails the build, after the other one has ended', async () => {
  const ended: string[] = [];
  await assert.rejects(
    release(releases, {
      log: () => {},
      liveVersion: async () => '1',
      deploy: async (group: string) => {
        if (group === 'agent') throw new Error('rolled back');
        await new Promise((resolve) => setTimeout(resolve, 20));
        ended.push(group);
      },
    }),
    /rolled back/,
  );
  assert.deepEqual(ended, ['api']);
});
