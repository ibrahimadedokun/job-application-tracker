variable "name" {
  type    = string
  default = "folio"
}
variable "environment" {
  type    = string
  default = "dev"
}
variable "region" {
  type    = string
  default = "eu-west-2"
}
variable "account_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "account_id must be a 12-digit AWS account ID."
  }
}
variable "model_id" {
  type = string
  validation {
    condition     = length(var.model_id) > 0 && !strcontains(var.model_id, "*") && !can(regex("^(us|eu|apac|global)\\.", var.model_id))
    error_message = "Use an explicit model ID or full inference-profile ARN without wildcards."
  }
}
variable "extra_model_arns" {
  type    = list(string)
  default = []
  validation {
    condition     = alltrue([for arn in var.extra_model_arns : can(regex("^arn:aws[^:]*:bedrock:[a-z0-9-]+:[0-9]*:foundation-model/[A-Za-z0-9._:-]+$", arn)) || can(regex("^arn:aws:bedrock:::foundation-model/[A-Za-z0-9._:-]+$", arn))])
    error_message = "Extra model resources must be explicit foundation-model ARNs."
  }
}
variable "lambda_bundle_path" { type = string }
variable "budget_amount" {
  type    = number
  default = 10
}
variable "budget_email" {
  type    = string
  default = ""
}
variable "cognito_domain_prefix" {
  type    = string
  default = ""
}

variable "privacy_url" {
  type        = string
  default     = ""
  description = "Published HTTPS privacy notice for this operator and deployment."
  validation {
    condition     = var.privacy_url == "" || can(regex("^https://[^[:space:]]+$", var.privacy_url))
    error_message = "Use an HTTPS privacy notice URL."
  }
}

variable "account_ledger" {
  type        = string
  default     = ""
  description = "Separate account closure ledger endpoint or table. Empty disables closure."
  validation {
    condition     = var.account_ledger == "" || can(regex("^[A-Za-z0-9_.-]{3,255}$", var.account_ledger))
    error_message = "Use the appropriate account ledger destination for this deployment."
  }
}
