# Personal Assistant

A chat and voice assistant for my portfolio, [aunghtetlinn.astrids.dev](https://aunghtetlinn.astrids.dev), and my
studio, [astrids.dev](https://astrids.dev). It is live on both. On the portfolio it answers only about me, on Astrid only about
the studio, its work and its prices. Visitors can also leave a message, which arrives by email,
and book a 30-minute meeting in my calendar. Everything in AWS is created by Terraform.

- **Chat** answers in the visitor's language.
- **Calls** run in the browser, through the microphone. No phone and no app is needed.
- **Meetings** can be booked in a chat or on a call. The assistant offers only times that are free in my Google Calendar,
  in the visitor's own time zone, and Google emails the invitation with a Meet link.
- **Costs are capped.** Every visitor and every day has a limit, and a safety stop switches everything off before a
  bill can grow.

## How it works

```mermaid
flowchart LR
  site[Website widget] -->|chat, start a call| gw[API Gateway]
  gw --> api[Lambda<br>api]
  api -->|text| lex[Lex]
  api -->|new call| connect[Connect]
  site <-->|voice| connect
  connect -->|speech| lex
  lex --> agent[Lambda<br>agent]
  agent --> bedrock[Bedrock<br>Ergo, Nova Pro]
  agent --> db[(DynamoDB)]
  agent -->|visitor's message| sns[SNS<br>email]
  agent -->|free times, bookings| gcal[Google Calendar<br>through Apps Script]
```

| AWS service | What it does here |
|---|---|
| API Gateway | The address the websites talk to. Browsers can use it only from the two websites |
| Lambda | `api` takes requests from the websites, `agent` decides what to say, `stop` is the safety stop |
| Amazon Lex | Runs the conversation, and turns the caller's speech into text |
| Amazon Connect | Carries the voice call between the browser and Lex |
| Amazon Polly | The voice the caller hears |
| Amazon Bedrock | The AI model: Amazon Ergo 1.0, with Amazon Nova Pro when Ergo is busy |
| DynamoDB | Conversations and usage counters. They delete themselves after 30 days |
| SNS | Emails visitors' messages and new bookings, and carries the alarm of the safety stop |
| AWS Budgets, EventBridge Scheduler | Trigger the safety stop |
| CloudWatch | Logs, and the alarm that takes a bad version back |
| CodeBuild, CodeDeploy | Test, build and release every change |
| S3, Systems Manager Parameter Store | Terraform's state, the settings that don't belong in a public repository, and the encrypted key to the calendar |
| IAM | A separate, narrow role for each part |

What the assistant knows is in [portfolio.md](lambda/src/knowledge/portfolio.md) and
[astrid.md](lambda/src/knowledge/astrid.md). Each website is given only its own file. How the assistant behaves is in
[lambda/src/brain.ts](lambda/src/brain.ts).

## How it is deployed

```mermaid
flowchart LR
  push[Push to main] --> gh[GitHub Actions]
  gh -->|starts| cb[CodeBuild]
  cb -->|test, build| tf[Terraform]
  tf -->|new Lambda version| cd[CodeDeploy]
  cd -->|10% for 5 minutes, then 100%| live[Live]
  cd -.->|errors| back[Previous version]
```

1. **GitHub Actions** signs in to AWS without a stored key, and only for `main`. It starts the build
   ([deploy.yml](.github/workflows/deploy.yml)).
2. **CodeBuild** runs the type check, the tests and the build, then plans the change with Terraform
   ([buildspec.yml](buildspec.yml)).
3. **[check-plan.mjs](scripts/check-plan.mjs)** reads the plan. The pipeline may ship code, the bot, the call flow and
   the API. A plan that changes permissions, budgets, data or the safety stop is refused before anything happens, and
   so is a deploy while the safety stop is active.
4. **Terraform** applies the plan. It publishes a new version of a changed function, which no visitor sees yet.
5. **CodeDeploy** gives the new version to 10% of visitors, and to everyone five minutes later. If it crashes, a
   CloudWatch alarm sends everyone back to the previous version ([deploy.tf](infra/deploy.tf)).

## What is where

| | |
|---|---|
| [infra/](infra) | Terraform for the assistant |
| [pipeline/](pipeline) | Terraform for the pipeline and its permissions. Applied by hand, so the pipeline can't change itself |
| [lambda/src/](lambda/src) | The three functions |
| [calendar/](calendar) | The script that runs in Google and connects the calendar |
| [widget/src/](widget/src) | The chat and call window for the websites, without a framework |
| [scripts/](scripts) | The plan check, the release step and helpers for working on it |

## Try it without AWS

```bash
npm ci && npm test
```

```bash
npm run mock
```

`npm run mock` runs the assistant on your computer with stand-in answers, on `http://localhost:4010`. `terraform test`
plans the whole setup against pretend AWS providers:

```bash
cd infra && terraform init -backend=false && terraform test
```

## Put it in your own AWS account

You need Node.js 24, Terraform 1.11 or newer, the AWS command line and the GitHub command line. Copy the repository,
write your own files in [lambda/src/knowledge](lambda/src/knowledge), and change the websites in `allowed_origins` and the limits in
[infra/variables.tf](infra/variables.tf).

**1. The pipeline.** Copy `terraform.tfvars.example` to `terraform.tfvars` in both `pipeline/` and `infra/`, and fill
them in. If your AWS sign-in isn't called `aung-assistant`, add `aws_profile = "..."` to both.

```bash
cd pipeline && terraform init && terraform apply
```

**2. The assistant.** The first time is by hand. The second command hands the sign-in to Terraform's
storage and the scripts, and the bucket's name is what step 1 printed as `state_bucket`.

```bash
npm ci && npm run build
```

```bash
eval "$(aws configure export-credentials --profile aung-assistant --format env)" && export AWS_REGION=ap-southeast-1
```

```bash
cd infra && terraform init -backend-config="bucket=BUCKET" -backend-config="region=ap-southeast-1"
```

```bash
terraform plan -out deploy.tfplan && terraform apply deploy.tfplan
```

AWS then sends an email titled "AWS Notification - Subscription Confirmation". Visitors' messages arrive only after its
link is clicked.

**3. Connect GitHub.** From now on, a push to `main` deploys.

```bash
gh secret set AWS_ROLE --body "$(terraform -chdir=pipeline output -raw github_role)"
```

```bash
gh variable set AWS_REGION --body ap-southeast-1
```

**4. The websites.** `npm run build` puts the window in `dist/widget`. Copy that folder into a website and call it with
the `api_url` that Terraform printed.

### Meetings

The assistant reaches Google Calendar through a small script of your own, [calendar/Code.js](calendar/Code.js). It runs in
your Google account, so no Google password or token leaves it. It tells the assistant only when you are busy, never with
whom or why. Until it is set up, the assistant takes a message instead.

1. Set the calendar to your own time zone in its settings: Google writes the title of every invitation in it.
2. Make a key: `openssl rand -hex 32`. Its SHA-256 is `printf %s <key> | sha256sum`.
3. Signed in to the Google account with the calendar, create a project on [script.google.com](https://script.google.com).
   In the project settings, tick "Show appsscript.json manifest file in editor". Copy both files from [calendar/](calendar)
   into it, and put the SHA-256 into `KEY_HASH`.
4. Run `test` once and approve the calendar access.
5. **Deploy > New deployment > Web app**, run as you, open to anyone. The key keeps everyone else out.
6. Store the address and the key in AWS, encrypted:

   ```sh
   aws ssm put-parameter --name /aung-assistant/calendar --type SecureString \
     --value '{"url":"https://script.google.com/macros/s/.../exec","key":"..."}'
   ```

The hours, the notice and how far ahead visitors can book are at the top of
[lambda/src/meetings.ts](lambda/src/meetings.ts). One email address
can have two upcoming meetings (`PER_EMAIL`). Otherwise any slot that overlaps nothing in the calendar can be booked.

### Changes the pipeline refuses

Plan and apply them by hand, as in step 2. If a function changed too, move visitors to its new version:

```bash
terraform output -json releases | node ../scripts/release.mjs
```

## Costs and the safety stop

Nothing here runs around the clock, so without visitors it costs almost nothing. At the limits in
[infra/variables.tf](infra/variables.tf):

| | Price | Limit per month | At most |
|---|---|---|---|
| Browser calls | about $0.048 a minute | 200 calls, about 5 minutes each | about $48 |
| Chat | $0.00075 a message | 10,000 messages | about $7.50 |
| AI model | about $0.003 to $0.005 an answer | the limits above | about $35 to $60 |
| Builds | first 100 minutes a month free, then about $0.005 a minute | about 10 minutes a deploy | |

The safety stop ([infra/safety.tf](infra/safety.tf)) sets both functions to zero copies, so no chat, call or AI
request can start. It does that, and sends an email, when a charge would reach the card, when most of the AWS credits
are used, or shortly before they expire. AWS updates these sums only every 8 to 12 hours, so the daily limits keep a
single day to about $30: 100 calls and 1,000 messages, of which one visitor gets 5 and 100. The stop stays on until
`terraform apply` is run by hand.

## Good to know

- The AWS provider has no type for a Lex bot alias, and the AWSCC provider fails on Lex bots, because AWS never returns
  their languages. The bot is therefore written as `aws_cloudcontrolapi_resource`, and changed by
  [update-bot.mjs](scripts/update-bot.mjs), because AWS takes languages and phrases only as a whole.
- Lex stops hearing a caller after perfect silence, for example from a muted microphone, so the call button always adds
  a very faint hiss.
- A phone number is one line away: `phone_number_country = "US"` in `infra/terraform.tfvars`.

## Remove everything

```bash
cd infra && terraform destroy
```

Then empty the bucket with Terraform's state, take its `prevent_destroy` out of [pipeline/main.tf](pipeline/main.tf),
and do the same in `pipeline`.
