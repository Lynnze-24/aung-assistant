import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/*
 * Stops the pipeline before it changes something only the owner may change by hand:
 *   terraform show -json deploy.tfplan | node ../scripts/check-plan.mjs
 * The pipeline ships code, the bot, the call flow and the API. Permissions, budgets, data and the safety stop are not
 * on this list, and the pipeline's AWS role can't change them either (pipeline/main.tf). Checking the whole plan first
 * keeps a deploy from stopping halfway.
 */
const PIPELINE_MAY = {
  'aws_apigatewayv2_api.this': ['update'],
  'aws_apigatewayv2_integration.api': ['update'],
  'aws_apigatewayv2_route.this': ['create', 'update', 'delete'],
  'aws_apigatewayv2_stage.live': ['update'],
  'aws_cloudcontrolapi_resource.bot': ['update'],
  'aws_cloudcontrolapi_resource.bot_alias': ['update'],
  'aws_cloudcontrolapi_resource.bot_version': ['create', 'delete'],
  'aws_connect_contact_flow.this': ['update'],
  'aws_lambda_function.agent': ['update'],
  'aws_lambda_function.api': ['update'],
  'terraform_data.bot': ['update'],
};

export function problems(plan) {
  const found = [];
  for (const { address, mode, change } of plan.resource_changes) {
    const allowed = PIPELINE_MAY[address.replace(/\[.*\]$/, '')] ?? [];
    const wanted = change.actions.filter((action) => action !== 'no-op');
    if (mode === 'data' || !wanted.length) continue;

    if (change.before?.reserved_concurrent_executions === 0) {
      found.push(`${address}: the safety stop has switched it off, and only the owner switches it on again`);
    } else if (!wanted.every((action) => allowed.includes(action))) {
      found.push(`${address}: ${wanted.join(' and ')}`);
    }
  }
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const found = problems(JSON.parse(readFileSync(0, 'utf8')));
  if (found.length) {
    console.error(`Nothing was deployed. These changes have to be applied by hand:\n${found.map((f) => `- ${f}`).join('\n')}`);
    process.exit(1);
  }
  console.log('The plan changes only what the pipeline may change.');
}
