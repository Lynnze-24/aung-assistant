# Two small functions, bundled by `npm run build` into ../dist. A third one, the safety stop, is in safety.tf.
#   agent: Lex calls it on every turn of a chat or call; it asks the AI model, passes messages on and books meetings
#   api:   the websites call it, through API Gateway

locals {
  functions = toset(["agent", "api"])

  # The address and key of the calendar script, encrypted. It is put there by hand (README.md, "Meetings"), so that
  # neither the code nor Terraform's state holds the key.
  calendar_parameter = "/${local.name}/calendar"

  # settings both functions share
  common_env = {
    TABLE            = aws_dynamodb_table.store.name
    KEEP_DAYS        = var.keep_days
    MAX_CALL_SECONDS = var.limits.call_minutes * 60
    CALLS_PER_DAY    = var.limits.calls_per_day
    CALLS_PER_MONTH  = var.limits.calls_per_month
  }
}

data "archive_file" "function" {
  for_each    = local.functions
  type        = "zip"
  source_dir  = "${path.module}/../dist/${each.key}"
  output_path = "${path.module}/.build/${each.key}.zip"
  # the same file on Windows and in CodeBuild
  output_file_mode = "0644"
}

resource "aws_cloudwatch_log_group" "function" {
  for_each          = local.functions
  name              = "/aws/lambda/${local.name}-${each.key}"
  retention_in_days = 14
}

resource "aws_iam_role" "function" {
  for_each = local.functions
  name     = "${local.name}-${each.key}"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lambda.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "common" {
  for_each = local.functions
  name     = "logs-and-table"
  role     = aws_iam_role.function[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.function[each.key].arn}:*"
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
        Resource = aws_dynamodb_table.store.arn
      },
    ]
  })
}

resource "aws_iam_role_policy" "agent" {
  name = "model-and-email"
  role = aws_iam_role.function["agent"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # these models run in whichever AWS region has room, and each of them needs the permission
        Effect = "Allow"
        Action = "bedrock:InvokeModel"
        Resource = flatten([for id in [var.model_id, var.backup_model_id] : [
          "arn:aws:bedrock:${var.region}:${local.account_id}:inference-profile/${id}",
          "arn:aws:bedrock:*::foundation-model/${replace(id, "/^(global|apac)\\./", "")}",
          "arn:aws:bedrock:::foundation-model/${replace(id, "/^(global|apac)\\./", "")}",
        ]])
      },
      {
        Effect   = "Allow"
        Action   = "sns:Publish"
        Resource = aws_sns_topic.leads.arn
      },
      {
        Effect   = "Allow"
        Action   = "ssm:GetParameter"
        Resource = "arn:aws:ssm:${var.region}:${local.account_id}:parameter${local.calendar_parameter}"
      },
    ]
  })
}

resource "aws_iam_role_policy" "api" {
  name = "chat-and-calls"
  role = aws_iam_role.function["api"].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "lex:RecognizeText"
        Resource = local.bot_alias_arn
      },
      {
        Effect   = "Allow"
        Action   = "connect:StartWebRTCContact"
        Resource = aws_connect_contact_flow.this["browser"].arn
      },
      {
        Effect   = "Allow"
        Action   = "connect:StopContact"
        Resource = "${aws_connect_instance.this.arn}/contact/*"
      },
    ]
  })
}

resource "aws_lambda_function" "agent" {
  function_name    = "${local.name}-agent"
  publish          = true # every change becomes a numbered version, see deploy.tf
  role             = aws_iam_role.function["agent"].arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.function["agent"].output_path
  source_code_hash = data.archive_file.function["agent"].output_base64sha256
  memory_size      = 512
  timeout          = 28 # Lex waits 30 seconds at most

  environment {
    variables = merge(local.common_env, {
      MODEL_ID        = var.model_id
      BACKUP_MODEL_ID = var.backup_model_id
      TOPIC_ARN       = aws_sns_topic.leads.arn

      CALENDAR_PARAMETER = local.calendar_parameter
      MEETINGS_PER_DAY   = var.limits.meetings_per_day
    })
  }

  depends_on = [aws_iam_role_policy.common, aws_iam_role_policy.agent]
}

resource "aws_lambda_function" "api" {
  function_name    = "${local.name}-api"
  publish          = true # every change becomes a numbered version, see deploy.tf
  role             = aws_iam_role.function["api"].arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.function["api"].output_path
  source_code_hash = data.archive_file.function["api"].output_base64sha256
  memory_size      = 512
  timeout          = 29 # API Gateway waits 30 seconds at most

  environment {
    variables = merge(local.common_env, {
      BOT_ID              = local.bot_id
      BOT_ALIAS_ID        = local.bot_alias_id
      CONNECT_INSTANCE_ID = aws_connect_instance.this.id
      CONTACT_FLOW_ID     = aws_connect_contact_flow.this["browser"].contact_flow_id
      ALLOWED_ORIGINS     = join(",", var.allowed_origins)
      CALLS_PER_VISITOR   = var.limits.calls_per_visitor
      CHATS_PER_DAY       = var.limits.chats_per_day
      CHATS_PER_MONTH     = var.limits.chats_per_month
      CHATS_PER_VISITOR   = var.limits.chats_per_visitor
      PHONE_NUMBER        = join("", aws_connect_phone_number.this[*].phone_number)
    })
  }

  depends_on = [aws_iam_role_policy.common, aws_iam_role_policy.api]
}
