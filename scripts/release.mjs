import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CodeDeployClient, CreateDeploymentCommand, waitUntilDeploymentSuccessful } from '@aws-sdk/client-codedeploy';
import { GetAliasCommand, LambdaClient } from '@aws-sdk/client-lambda';

/*
 * Moves visitors to the versions Terraform has published, through CodeDeploy:
 *   terraform output -json releases | node ../scripts/release.mjs
 * It waits for the result, so a version that CodeDeploy took back makes the build fail.
 */

export function appSpec(name, from, to) {
  const Properties = { Name: name, Alias: 'live', CurrentVersion: from, TargetVersion: to };
  return JSON.stringify({ version: 0.0, Resources: [{ [name]: { Type: 'AWS::Lambda::Function', Properties } }] });
}

/** Deploys every function whose alias isn't on its newest version. Fails if one of them fails, after all have ended. */
export async function release(releases, { liveVersion, deploy, log }) {
  const results = await Promise.allSettled(
    Object.entries(releases).map(async ([group, { function: name, version }]) => {
      const from = await liveVersion(name);
      if (from === version) return log(`${group}: version ${version} is already live`);
      log(`${group}: moving visitors from version ${from} to ${version}`);
      await deploy(group, appSpec(name, from, version));
      log(`${group}: version ${version} is live`);
    }),
  );
  const failed = results.filter((r) => r.status === 'rejected').map((r) => r.reason);
  if (failed.length) throw new AggregateError(failed, failed.map((e) => e.message).join('\n'));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const lambda = new LambdaClient({});
  const client = new CodeDeployClient({});
  await release(JSON.parse(readFileSync(0, 'utf8')), {
    log: console.log,
    liveVersion: async (FunctionName) => (await lambda.send(new GetAliasCommand({ FunctionName, Name: 'live' }))).FunctionVersion,
    deploy: async (deploymentGroupName, content) => {
      const revision = { revisionType: 'AppSpecContent', appSpecContent: { content } };
      const { deploymentId } = await client.send(new CreateDeploymentCommand({ applicationName: 'aung-assistant', deploymentGroupName, revision }));
      await waitUntilDeploymentSuccessful({ client, maxWaitTime: 1200, minDelay: 10, maxDelay: 15 }, { deploymentId });
    },
  });
}
