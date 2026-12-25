# The safety stop keeps the card at zero. It switches everything off, with an email, when
#   - a charge would reach the card that the credits don't cover,
#   - most of the credits are used, or
#   - the credits are about to expire.
# AWS updates these sums only every 8 to 12 hours, so the limits in variables.tf are what keeps a single day small.

resource "aws_budgets_budget" "card" {
  name         = "${local.name}-card"
  budget_type  = "COST"
  limit_amount = "1"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # credits, refunds and taxes are all counted: this is the amount that is left to pay
  cost_types {
    include_credit = true
    include_refund = true
    include_tax    = true
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = var.card_stop_usd
    threshold_type             = "ABSOLUTE_VALUE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.notify_email]
    subscriber_sns_topic_arns  = [aws_sns_topic.stop.arn]
  }

  # AWS tests the topic when the budget is created
  depends_on = [aws_sns_topic_policy.stop, aws_sns_topic_subscription.stop]
}

resource "aws_budgets_budget" "credits" {
  name              = "${local.name}-credits"
  budget_type       = "COST"
  limit_amount      = tostring(var.credits.stop_usd)
  limit_unit        = "USD"
  time_unit         = "CUSTOM"
  time_period_start = "${var.credits.from}_00:00"
  time_period_end   = "${var.credits.until}_00:00"

  # the full price of everything used, which is what the credits pay
  cost_types {
    include_credit = false
    include_refund = false
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.notify_email]
    subscriber_sns_topic_arns  = [aws_sns_topic.stop.arn]
  }

  depends_on = [aws_sns_topic_policy.stop, aws_sns_topic_subscription.stop]
}

resource "aws_scheduler_schedule" "credits_end" {
  name                = "${local.name}-credits-end"
  schedule_expression = "at(${var.credits.stop_at})"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.stop.arn
    role_arn = aws_iam_role.scheduler.arn
    input    = jsonencode({ reason = "credits-end" })
  }

  depends_on = [aws_iam_role_policy.scheduler]
}

resource "aws_iam_role" "scheduler" {
  name = "${local.name}-scheduler"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "scheduler.amazonaws.com" }
      Condition = { StringEquals = { "aws:SourceAccount" = local.account_id } }
    }]
  })
}

resource "aws_iam_role_policy" "scheduler" {
  name = "run-the-stop"
  role = aws_iam_role.scheduler.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = "lambda:InvokeFunction"
      Resource = aws_lambda_function.stop.arn
    }]
  })
}

resource "aws_sns_topic" "stop" {
  name = "${local.name}-stop"
}

resource "aws_sns_topic_policy" "stop" {
  arn = aws_sns_topic.stop.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sns:Publish"
      Principal = { Service = "budgets.amazonaws.com" }
      Resource  = aws_sns_topic.stop.arn
      Condition = {
        StringEquals = { "aws:SourceAccount" = local.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:budgets::${local.account_id}:*" }
      }
    }]
  })
}

resource "aws_sns_topic_subscription" "stop" {
  topic_arn  = aws_sns_topic.stop.arn
  protocol   = "lambda"
  endpoint   = aws_lambda_function.stop.arn
  depends_on = [aws_lambda_permission.stop]
}

resource "aws_lambda_permission" "stop" {
  statement_id  = "budget-topic"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.stop.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.stop.arn
}

data "archive_file" "stop" {
  type             = "zip"
  source_dir       = "${path.module}/../dist/stop"
  output_path      = "${path.module}/.build/stop.zip"
  output_file_mode = "0644"
}

resource "aws_cloudwatch_log_group" "stop" {
  name              = "/aws/lambda/${local.name}-stop"
  retention_in_days = 14
}

resource "aws_iam_role" "stop" {
  name = "${local.name}-stop"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "stop" {
  name = "switch-off-and-email"
  role = aws_iam_role.stop.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.stop.arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = "lambda:PutFunctionConcurrency"
        Resource = [aws_lambda_function.api.arn, aws_lambda_function.agent.arn]
      },
      {
        Effect   = "Allow"
        Action   = "sns:Publish"
        Resource = aws_sns_topic.leads.arn
      },
    ]
  })
}

resource "aws_lambda_function" "stop" {
  function_name    = "${local.name}-stop"
  role             = aws_iam_role.stop.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.stop.output_path
  source_code_hash = data.archive_file.stop.output_base64sha256
  memory_size      = 256
  timeout          = 30

  environment {
    variables = {
      # the website's entrance first: without it nothing new can start
      STOP_FUNCTIONS = join(",", [aws_lambda_function.api.function_name, aws_lambda_function.agent.function_name])
      TOPIC_ARN      = aws_sns_topic.leads.arn
    }
  }

  depends_on = [aws_iam_role_policy.stop]
}
