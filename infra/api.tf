# The address the websites talk to.

resource "aws_apigatewayv2_api" "this" {
  name          = local.name
  protocol_type = "HTTP"

  cors_configuration {
    allow_origins = var.allowed_origins
    allow_methods = ["GET", "POST"]
    allow_headers = ["content-type"]
    max_age       = 86400
  }
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_alias.api.invoke_arn
  payload_format_version = "2.0"

  depends_on = [aws_lambda_permission.api]
}

resource "aws_apigatewayv2_route" "this" {
  for_each  = toset(["GET /config", "POST /chat", "POST /call", "POST /call/end"])
  api_id    = aws_apigatewayv2_api.this.id
  route_key = each.key
  target    = "integrations/${aws_apigatewayv2_integration.api.id}"
}

resource "aws_apigatewayv2_stage" "live" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_rate_limit  = 5
    throttling_burst_limit = 10
  }
}

resource "aws_lambda_permission" "api" {
  statement_id  = "api"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  qualifier     = aws_lambda_alias.api.name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"

  lifecycle {
    create_before_destroy = true
  }
}

output "api_url" {
  description = "Set this as NEXT_PUBLIC_ASSISTANT_API in both websites."
  value       = aws_apigatewayv2_api.this.api_endpoint
}

output "phone_number" {
  description = "The claimed number, if there is one."
  value       = one(aws_connect_phone_number.this[*].phone_number)
}

output "connect_console" {
  description = "Connect's own admin site for this instance."
  value       = "https://${local.instance_alias}.my.connect.aws"
}
