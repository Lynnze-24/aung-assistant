terraform {
  required_version = ">= 1.10"

  # the bucket comes from ../pipeline; its name is given to `terraform init`, see the README
  backend "s3" {
    key          = "infra/terraform.tfstate"
    use_lockfile = true
  }

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }
}

# allowed_account_ids stops a deploy into any other account this computer can sign in to.
provider "aws" {
  region              = var.region
  profile             = var.aws_profile == "" ? null : var.aws_profile
  allowed_account_ids = [var.account_id]
  default_tags {
    tags = { project = local.name }
  }
}

data "aws_caller_identity" "me" {}

locals {
  name       = "aung-assistant"
  account_id = data.aws_caller_identity.me.account_id
  # Connect instance names are shared by all AWS customers, so this one gets a short suffix.
  instance_alias = "${local.name}-${substr(sha256(local.account_id), 0, 8)}"
}

# Conversations, call records and usage counters. Rows delete themselves.
resource "aws_dynamodb_table" "store" {
  name         = local.name
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "pk"

  attribute {
    name = "pk"
    type = "S"
  }

  ttl {
    attribute_name = "expiresAt"
    enabled        = true
  }
}

# Messages visitors leave for Aung. AWS emails a link that has to be confirmed once.
resource "aws_sns_topic" "leads" {
  name = "${local.name}-leads"
}

resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.leads.arn
  protocol  = "email"
  endpoint  = var.notify_email
}

# Emails when usage grows. Credits are left out of the sum, so real usage shows even while credits pay for it.
resource "aws_budgets_budget" "monthly" {
  name         = "${local.name}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_types {
    include_credit = false
    include_refund = false
  }

  dynamic "notification" {
    for_each = [25, 60, 100]
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value
      threshold_type             = "PERCENTAGE"
      notification_type          = "ACTUAL"
      subscriber_email_addresses = [var.notify_email]
    }
  }
}
