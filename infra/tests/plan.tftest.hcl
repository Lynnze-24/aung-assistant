# Runs the whole configuration against pretend AWS providers: no account, no cost.
#   terraform test

mock_provider "aws" {
  # Every run below only plans, so the script that changes the real bot never runs. The pretend values stand in for
  # what AWS would answer.
  override_during = plan

  mock_data "aws_caller_identity" {
    defaults = { account_id = "111122223333" }
  }
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::111122223333:role/mock" }
  }
  mock_resource "aws_lambda_function" {
    defaults = {
      arn        = "arn:aws:lambda:ap-southeast-1:111122223333:function:mock"
      invoke_arn = "arn:aws:apigateway:ap-southeast-1:lambda:path/2015-03-31/functions/mock/invocations"
    }
  }
  mock_resource "aws_lambda_alias" {
    defaults = {
      arn        = "arn:aws:lambda:ap-southeast-1:111122223333:function:mock:live"
      invoke_arn = "arn:aws:apigateway:ap-southeast-1:lambda:path/2015-03-31/functions/mock:live/invocations"
    }
  }
  mock_resource "aws_dynamodb_table" {
    defaults = { arn = "arn:aws:dynamodb:ap-southeast-1:111122223333:table/mock" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:ap-southeast-1:111122223333:mock" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:ap-southeast-1:111122223333:log-group:mock" }
  }
  mock_resource "aws_connect_instance" {
    defaults = {
      id  = "11111111-2222-3333-4444-555555555555"
      arn = "arn:aws:connect:ap-southeast-1:111122223333:instance/11111111-2222-3333-4444-555555555555"
    }
  }
  mock_resource "aws_connect_contact_flow" {
    defaults = {
      arn             = "arn:aws:connect:ap-southeast-1:111122223333:instance/11111111-2222-3333-4444-555555555555/contact-flow/66666666-7777-8888-9999-000000000000"
      contact_flow_id = "66666666-7777-8888-9999-000000000000"
    }
  }
  mock_resource "aws_connect_phone_number" {
    defaults = { phone_number = "+15550100" }
  }
  # stands in for the bot, its version and its alias at once
  mock_resource "aws_cloudcontrolapi_resource" {
    defaults = {
      id         = "ALIASIDXXX|BOTIDXXXXX"
      properties = "{\"Id\":\"BOTIDXXXXX\",\"BotVersion\":\"1\",\"BotAliasId\":\"ALIASIDXXX\",\"Arn\":\"arn:aws:lex:ap-southeast-1:111122223333:bot-alias/BOTIDXXXXX/ALIASIDXXX\"}"
    }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = {
      execution_arn = "arn:aws:execute-api:ap-southeast-1:111122223333:mock"
      api_endpoint  = "https://mock.execute-api.ap-southeast-1.amazonaws.com"
    }
  }
}

variables {
  account_id   = "111122223333"
  notify_email = "someone@example.com"
}

run "without_a_phone_number" {
  command = plan

  assert {
    condition     = length(aws_connect_phone_number.this) == 0 && length(aws_connect_contact_flow.this) == 1
    error_message = "No number should be claimed unless a country is set."
  }

  assert {
    condition     = aws_lambda_function.api.environment[0].variables.PHONE_NUMBER == ""
    error_message = "The website must not be told about a number that doesn't exist."
  }

  # every block of the call flow leads to a block that exists
  assert {
    condition = alltrue(flatten([
      for flow in [jsondecode(aws_connect_contact_flow.this["browser"].content)] : [
        contains(flow.Actions[*].Identifier, flow.StartAction),
        toset(flow.Actions[*].Identifier) == toset(keys(flow.Metadata.ActionMetadata)),
        [for action in flow.Actions : [
          contains(flow.Actions[*].Identifier, try(action.Transitions.NextAction, flow.StartAction)),
          [for e in concat(try(action.Transitions.Errors, []), try(action.Transitions.Conditions, [])) : contains(flow.Actions[*].Identifier, e.NextAction)],
        ]],
      ]
    ]))
    error_message = "The call flow points at a block that doesn't exist."
  }

  assert {
    condition = [
      for a in jsondecode(aws_connect_contact_flow.this["browser"].content).Actions :
      a.Parameters.LexSessionAttributes.callId if a.Type == "ConnectParticipantWithLexBot"
    ] == ["$.Attributes.callId", "$.Attributes.callId"]
    error_message = "Browser calls must carry their id, or they are counted twice."
  }

  # a caller is offered times in their own time zone
  assert {
    condition = [
      for a in jsondecode(aws_connect_contact_flow.this["browser"].content).Actions :
      a.Parameters.LexSessionAttributes.tz if a.Type == "ConnectParticipantWithLexBot"
    ] == ["$.Attributes.tz", "$.Attributes.tz"]
    error_message = "Browser calls must carry the visitor's time zone."
  }

  # the key to the calendar is one parameter, and only the agent may read it
  assert {
    condition = (
      contains(flatten([for s in jsondecode(aws_iam_role_policy.agent.policy).Statement : s.Resource if s.Action == "ssm:GetParameter"]),
      "arn:aws:ssm:ap-southeast-1:111122223333:parameter${aws_lambda_function.agent.environment[0].variables.CALENDAR_PARAMETER}") &&
      !strcontains(aws_iam_role_policy.api.policy, "ssm:")
    )
    error_message = "The agent must be able to read the calendar's key, and nobody else."
  }

  # everything off at the first cent on the card
  assert {
    condition = (
      aws_budgets_budget.card.cost_types[0].include_credit &&
      one(aws_budgets_budget.card.notification).threshold == 0.01 &&
      one(aws_budgets_budget.card.notification).threshold_type == "ABSOLUTE_VALUE" &&
      length(one(aws_budgets_budget.card.notification).subscriber_sns_topic_arns) == 1
    )
    error_message = "The safety stop must count what reaches the card, and stop at the first cent."
  }

  # and before the credits run out or expire
  assert {
    condition = (
      !aws_budgets_budget.credits.cost_types[0].include_credit &&
      aws_budgets_budget.credits.limit_amount == "140" &&
      length(one(aws_budgets_budget.credits.notification).subscriber_sns_topic_arns) == 1 &&
      aws_scheduler_schedule.credits_end.schedule_expression == "at(2027-12-20T00:00:00)"
    )
    error_message = "The safety stop must act before the credits end."
  }

  assert {
    condition     = aws_lambda_function.stop.environment[0].variables.STOP_FUNCTIONS == "${aws_lambda_function.api.function_name},${aws_lambda_function.agent.function_name}"
    error_message = "The safety stop must switch off both functions."
  }

  # everyone goes through the alias, or CodeDeploy would have nothing to move
  assert {
    condition = (
      aws_apigatewayv2_integration.api.integration_uri == aws_lambda_alias.api.invoke_arn &&
      strcontains(aws_cloudcontrolapi_resource.bot_alias.desired_state, aws_lambda_alias.agent.arn) &&
      aws_lambda_permission.api.qualifier == "live" && aws_lambda_permission.lex.qualifier == "live"
    )
    error_message = "The websites and the bot must call the version that is live."
  }

  assert {
    condition = alltrue([
      for g in aws_codedeploy_deployment_group.function :
      one(g.auto_rollback_configuration).enabled && one(g.alarm_configuration).enabled && length(one(g.alarm_configuration).alarms) == 1
    ])
    error_message = "A version that crashes must be taken back."
  }

  # no function may touch every resource
  assert {
    condition = alltrue(flatten([
      for p in [aws_iam_role_policy.agent, aws_iam_role_policy.api, aws_iam_role_policy.common["agent"], aws_iam_role_policy.common["api"], aws_iam_role_policy.stop, aws_iam_role_policy.scheduler] :
      [for s in jsondecode(p.policy).Statement : !contains(flatten([s.Resource]), "*")]
    ]))
    error_message = "A function's permissions are too wide."
  }
}

run "with_a_phone_number" {
  command = plan

  variables {
    phone_number_country = "US"
  }

  assert {
    condition     = length(aws_connect_phone_number.this) == 1 && length(aws_connect_contact_flow.this) == 2
    error_message = "Setting a country should claim one number with its own flow."
  }

  assert {
    condition     = aws_lambda_function.api.environment[0].variables.PHONE_NUMBER == "+15550100" && output.phone_number == "+15550100"
    error_message = "The websites should learn the number."
  }

  # a phone call has no id from the website, so the assistant counts it itself
  assert {
    condition = alltrue([
      for a in jsondecode(aws_connect_contact_flow.this["phone"].content).Actions :
      !can(a.Parameters.LexSessionAttributes.callId) if a.Type == "ConnectParticipantWithLexBot"
    ])
    error_message = "Phone calls must not carry a website call id."
  }
}

run "refuses_a_mistyped_account" {
  command = plan
  variables {
    account_id = "1111-2222-3333"
  }
  expect_failures = [var.account_id]
}
