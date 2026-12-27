# Voice. A call from the browser or a phone runs a short flow: greet, hand over to the bot, hang up.

resource "aws_connect_instance" "this" {
  instance_alias            = local.instance_alias
  identity_management_type  = "CONNECT_MANAGED"
  inbound_calls_enabled     = true
  outbound_calls_enabled    = false
  contact_lens_enabled      = false
  contact_flow_logs_enabled = true
}

resource "aws_cloudwatch_log_group" "connect" {
  name              = "/aws/connect/${local.instance_alias}"
  retention_in_days = 14
}

resource "aws_cloudcontrolapi_resource" "connect_bot" {
  type_name = "AWS::Connect::IntegrationAssociation"
  desired_state = jsonencode({
    InstanceId      = aws_connect_instance.this.arn
    IntegrationType = "LEX_BOT"
    IntegrationArn  = local.bot_alias_arn
  })
}

locals {
  greeting = {
    portfolio = "Hi! I'm Aung's A.I. assistant. Ask me about Aung's work, leave a message, or book a meeting. How can I help?"
    astrid    = "Hi! I'm the A.I. assistant of Astrid, the software studio. Ask me about our work or prices, leave a message, or book a meeting. How can I help?"
  }
  sorry = "Sorry, something went wrong on our side. Please send a message from the website instead. Goodbye!"

  # How the bot listens on a call: 8 seconds to start speaking, and short pauses don't end a sentence.
  listening = {
    "x-amz-lex:audio:start-timeout-ms:*:*" = "8000"
    "x-amz-lex:audio:end-timeout-ms:*:*"   = "900"
    "x-amz-lex:audio:max-length-ms:*:*"    = "30000"
  }

  # What the bot is told about the caller. The website sends its own details; a phone call has none.
  # The phone flow only exists when a number is wanted.
  callers = {
    for caller, attributes in {
      browser = {
        channel = "call"
        site    = "$.Attributes.site"
        lang    = "$.Attributes.lang"
        tz      = "$.Attributes.tz"
        callId  = "$.Attributes.callId"
      }
      phone = {
        channel = "call"
        site    = "portfolio"
      }
    } : caller => attributes if caller == "browser" || var.phone_number_country != ""
  }

  # One block of the flow. Blocks run left to right; `at` only places it in the Connect editor.
  steps = {
    language = { type = "UpdateContactData", next = "voice", at = 0, params = { LanguageCode = "en-US", TargetContact = "Current" } }
    voice    = { type = "UpdateContactTextToSpeechVoice", next = "site", at = 1, params = { TextToSpeechVoice = var.voice, TextToSpeechEngine = "Neural" } }
    sorry    = { type = "MessageParticipant", next = "end", at = 4, params = { Text = local.sorry } }
  }

  flows = {
    for caller, attributes in local.callers : caller => jsonencode({
      Version     = "2019-10-30"
      StartAction = "language"
      Metadata = {
        EntryPointPosition = { x = 20, y = 20 }
        ActionMetadata = merge(
          { for id, step in local.steps : id => { position = { x = 200 + step.at * 260, y = 20 } } },
          { for i, site in keys(local.greeting) : site => { position = { x = 980, y = 20 + i * 240 } } },
          { site = { position = { x = 720, y = 20 } }, end = { position = { x = 1500, y = 20 } } },
        )
      }
      Actions = concat(
        [for id, step in local.steps : {
          Identifier = id
          Type       = step.type
          Parameters = step.params
          Transitions = {
            NextAction = step.next
            Conditions = []
            Errors     = [{ NextAction = step.next, ErrorType = "NoMatchingError" }]
          }
        }],
        # each website has a greeting of its own
        [for site, greeting in local.greeting : {
          Identifier = site
          Type       = "ConnectParticipantWithLexBot"
          Parameters = {
            Text                 = greeting
            LexV2Bot             = { AliasArn = local.bot_alias_arn }
            LexSessionAttributes = merge(local.listening, attributes)
          }
          # the bot has already said goodbye when it lets go of the call
          Transitions = {
            NextAction = "end"
            Conditions = []
            Errors = [
              { NextAction = "end", ErrorType = "NoMatchingCondition" },
              { NextAction = "sorry", ErrorType = "NoMatchingError" },
            ]
          }
        }],
        [
          {
            Identifier = "site"
            Type       = "Compare"
            Parameters = { ComparisonValue = "$.Attributes.site" }
            Transitions = {
              NextAction = "portfolio"
              Conditions = [{ NextAction = "astrid", Condition = { Operator = "Equals", Operands = ["astrid"] } }]
              Errors     = [{ NextAction = "portfolio", ErrorType = "NoMatchingCondition" }]
            }
          },
          { Identifier = "end", Type = "DisconnectParticipant", Parameters = {}, Transitions = {} },
        ],
      )
    })
  }
}

resource "aws_connect_contact_flow" "this" {
  for_each    = local.flows
  instance_id = aws_connect_instance.this.id
  name        = "${local.name} ${each.key}"
  description = "Greets the caller and hands the call to the assistant"
  type        = "CONTACT_FLOW"
  content     = each.value

  # Connect only accepts a flow whose bot is already linked to the instance.
  depends_on = [aws_cloudcontrolapi_resource.connect_bot]
}

# Optional phone number, off until phone_number_country is set.
resource "aws_connect_phone_number" "this" {
  count        = var.phone_number_country == "" ? 0 : 1
  target_arn   = aws_connect_instance.this.arn
  country_code = var.phone_number_country
  type         = var.phone_number_type
  description  = local.name
}

resource "aws_connect_phone_number_contact_flow_association" "this" {
  count           = length(aws_connect_phone_number.this)
  instance_id     = aws_connect_instance.this.id
  phone_number_id = aws_connect_phone_number.this[0].id
  contact_flow_id = aws_connect_contact_flow.this["phone"].contact_flow_id
}
