# The bot. Lex hears the visitor, the agent function decides what to say, Lex says it.
# The AI model does the understanding, so the bot needs very few phrases of its own.

locals {
  bot = {
    voice = var.voice
    # Names the speech recognition would otherwise mishear.
    names = ["Aung", "Aung Htet Lin", "Astrid", "Docusign", "Sumsub", "HubSpot", "Zendesk", "Ringdove", "Stemsong"]
    phrases = {
      AskAboutAung = [
        "who is Aung",
        "tell me about Aung",
        "what does Astrid do",
        "how much does a website cost",
        "how was this assistant built",
        "I want to leave a message",
        "is Aung available for work",
      ]
      Goodbye = ["goodbye", "bye", "bye bye", "that's all", "that's all thank you", "no that's all", "hang up", "end the call"]
    }
  }
}

resource "aws_iam_role" "bot" {
  name = "${local.name}-bot"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "lexv2.amazonaws.com" }
      Condition = { StringEquals = { "aws:SourceAccount" = local.account_id } }
    }]
  })
}

resource "aws_iam_role_policy" "bot" {
  name = "speak"
  role = aws_iam_role.bot.id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "polly:SynthesizeSpeech", Resource = "*" }]
  })
}

# Four items here and in connect.tf are written as aws_cloudcontrolapi_resource. The aws provider has no type of its
# own for a bot alias, and the awscc provider fails on bots, because AWS never returns their languages and phrases.
locals {
  bot_definition = {
    Name                    = local.name
    Description             = "Answers questions about Aung Htet Lin and the Astrid studio"
    RoleArn                 = aws_iam_role.bot.arn
    IdleSessionTTLInSeconds = 1800
    AutoBuildBotLocales     = true
    DataPrivacy             = { ChildDirected = false }

    BotLocales = [{
      LocaleId               = "en_US"
      NluConfidenceThreshold = 0.6
      VoiceSettings          = { VoiceId = local.bot.voice, Engine = "neural" }
      CustomVocabulary = {
        CustomVocabularyItems = [for name in local.bot.names : { Phrase = name, Weight = 2 }]
      }
      Intents = concat(
        [for name, phrases in local.bot.phrases : {
          Name                = name
          SampleUtterances    = [for phrase in phrases : { Utterance = phrase }]
          FulfillmentCodeHook = { Enabled = true }
        }],
        [{
          # everything Lex doesn't recognise, in any language
          Name                  = "FallbackIntent"
          ParentIntentSignature = "AMAZON.FallbackIntent"
          FulfillmentCodeHook   = { Enabled = true }
        }],
      )
    }]
  }
}

resource "aws_cloudcontrolapi_resource" "bot" {
  type_name     = "AWS::Lex::Bot"
  desired_state = jsonencode(local.bot_definition)

  depends_on = [aws_iam_role_policy.bot]

  lifecycle {
    ignore_changes = [desired_state] # changed below instead
  }
}

# Terraform can create the bot, but AWS refuses the way the provider sends changes to it. This sends them, and runs
# again whenever the definition changes.
resource "terraform_data" "bot" {
  triggers_replace = sha256(jsonencode(local.bot_definition))

  provisioner "local-exec" {
    command = "node ${path.module}/../scripts/update-bot.mjs"
    environment = merge(
      {
        AWS_REGION = var.region
        BOT_ID     = aws_cloudcontrolapi_resource.bot.id
        BOT        = jsonencode(local.bot_definition)
      },
      # by name, or the script could pick another sign-in on this computer
      var.aws_profile == "" ? {} : { AWS_PROFILE = var.aws_profile },
    )
  }
}

# A version is a frozen copy of the bot. A change to the bot above makes a new one.
resource "aws_cloudcontrolapi_resource" "bot_version" {
  type_name = "AWS::Lex::BotVersion"
  desired_state = jsonencode({
    BotId = local.bot_id
    BotVersionLocaleSpecification = [{
      LocaleId                = "en_US"
      BotVersionLocaleDetails = { SourceBotVersion = "DRAFT" }
    }]
  })

  lifecycle {
    create_before_destroy = true
    replace_triggered_by  = [terraform_data.bot]
  }
}

resource "aws_cloudcontrolapi_resource" "bot_alias" {
  type_name = "AWS::Lex::BotAlias"
  desired_state = jsonencode({
    BotId        = local.bot_id
    BotAliasName = "live"
    BotVersion   = jsondecode(aws_cloudcontrolapi_resource.bot_version.properties).BotVersion
    BotAliasLocaleSettings = [{
      LocaleId = "en_US"
      BotAliasLocaleSetting = {
        Enabled = true
        CodeHookSpecification = {
          LambdaCodeHook = {
            CodeHookInterfaceVersion = "1.0"
            LambdaArn                = aws_lambda_alias.agent.arn
          }
        }
      }
    }]
  })
}

# Taken from the ids, which never change. The other properties count as unknown while the bot is being changed, and
# then everything that uses them would seem to change too.
locals {
  bot_id        = aws_cloudcontrolapi_resource.bot.id
  bot_alias_id  = split("|", aws_cloudcontrolapi_resource.bot_alias.id)[0]
  bot_alias_arn = "arn:aws:lex:${var.region}:${local.account_id}:bot-alias/${local.bot_id}/${local.bot_alias_id}"
}

resource "aws_lambda_permission" "lex" {
  statement_id  = "lex"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.agent.function_name
  qualifier     = aws_lambda_alias.agent.name
  principal     = "lexv2.amazonaws.com"
  source_arn    = local.bot_alias_arn
}
