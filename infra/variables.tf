variable "account_id" {
  description = "The 12-digit ID of the AWS account. Terraform refuses to touch any other account."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "The account ID is 12 digits, without dashes."
  }
}

variable "aws_profile" {
  description = "Name of the AWS sign-in on this computer. Empty in the pipeline, which has its own role."
  type        = string
  default     = "aung-assistant"
}

variable "region" {
  description = "Singapore: the closest region to Myanmar with Connect and Lex."
  type        = string
  default     = "ap-southeast-1"
}

variable "notify_email" {
  description = "Where visitors' messages and spending alerts go."
  type        = string
}

variable "allowed_origins" {
  description = "Websites that may use the assistant."
  type        = list(string)
  default     = ["https://aunghtetlinn.astrids.dev", "https://astrids.dev"]
}

variable "phone_number_country" {
  description = "Two-letter country code to claim a phone number, for example US. Empty means no number."
  type        = string
  default     = ""
}

variable "phone_number_type" {
  description = "DID (local number) or TOLL_FREE. Only used when phone_number_country is set."
  type        = string
  default     = "DID"
}

variable "model_id" {
  description = "Amazon's own model on Amazon Bedrock. The free credits pay for it; they don't pay for Claude, which is sold through AWS Marketplace."
  type        = string
  default     = "global.amazon.ergo-1.0"
}

variable "backup_model_id" {
  description = "Answers when the model above is busy. Also Amazon's own, so the credits pay for it too."
  type        = string
  default     = "apac.amazon.nova-pro-v1:0"
}

variable "voice" {
  description = "Amazon Polly neural voice the caller hears."
  type        = string
  default     = "Joanna"
}

variable "keep_days" {
  description = "Days a conversation is kept before it deletes itself."
  type        = number
  default     = 30
}

variable "monthly_budget_usd" {
  description = "Emails go out at 25%, 60% and 100% of this, counted before credits. It shows how fast credits are used."
  type        = number
  default     = 20
}

variable "card_stop_usd" {
  description = "Everything is switched off when more than this would reach the card in a month, after credits."
  type        = number
  default     = 0.01
}

# 60 dollars are kept back: AWS reports costs 8 to 12 hours late, and the limits below allow about 30 dollars a day.
variable "credits" {
  description = "The free AWS credits. Everything is switched off when stop_usd of them is used, or at stop_at (UTC), before they end."
  type = object({
    from     = optional(string, "2026-12-01")
    until    = optional(string, "2027-12-25")
    stop_usd = optional(number, 140)
    stop_at  = optional(string, "2027-12-20T00:00:00")
  })
  default = {}
}

# Hard limits. A visitor is one IP address, a day is a UTC day. A call costs about 0.048 US dollars a minute, so 200 calls
# of 5 minutes is about 48 a month at most, and 100 of them about 24 on one day. A chat answer costs about half a cent, so
# 10000 is about 50 a month, and 1000 about 6 on one day.
variable "limits" {
  description = "Most calls and chat messages allowed, in total and for one visitor."
  type = object({
    call_minutes      = optional(number, 5)
    calls_per_day     = optional(number, 100)
    calls_per_month   = optional(number, 200)
    calls_per_visitor = optional(number, 5)
    chats_per_day     = optional(number, 1000)
    chats_per_month   = optional(number, 10000)
    chats_per_visitor = optional(number, 100)
  })
  default = {}
}
