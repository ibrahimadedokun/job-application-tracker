variable "name" {
  type    = string
  default = "folio"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,19}$", var.name))
    error_message = "Use a lowercase installation name of 2–20 letters, digits or hyphens, starting with a letter."
  }
}
variable "environment" {
  type    = string
  default = "dev"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,9}$", var.environment))
    error_message = "Use a lowercase environment of 1–10 letters, digits or hyphens."
  }
}
variable "region" {
  type    = string
  default = "eastus2"
}
variable "resource_group_region" {
  type        = string
  default     = null
  description = "Metadata location of the resource group; preserve it when moving an incomplete deployment's workload region."
}
variable "static_web_region" {
  type        = string
  default     = "eastus2"
  description = "Static Web Apps control-plane region, selected independently of the Functions/storage region."
}
variable "subscription_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9a-fA-F-]{36}$", var.subscription_id))
    error_message = "Set the Azure subscription UUID."
  }
}
variable "tenant_id" {
  type = string
  validation {
    condition     = can(regex("^[0-9a-fA-F-]{36}$", var.tenant_id))
    error_message = "Set the Entra tenant UUID."
  }
}
variable "budget_amount" {
  type    = number
  default = 10
  validation {
    condition     = var.budget_amount > 0
    error_message = "Budget amounts must be positive."
  }
}
variable "budget_email" {
  type    = string
  default = ""
  validation {
    condition     = var.budget_email == "" || (can(regex("^[^ @]+@[^ @]+\\.[^ @]+$", var.budget_email)) && var.budget_start_date != null)
    error_message = "When enabling budget alerts, set an email and budget_start_date to the first day of the deployment month."
  }
}
variable "budget_start_date" {
  type        = string
  default     = null
  description = "First day of the initial deployment month. Keep stable thereafter."
  validation {
    condition     = var.budget_start_date == null || can(regex("^[0-9]{4}-[0-9]{2}-01T00:00:00Z$", var.budget_start_date))
    error_message = "Use YYYY-MM-01T00:00:00Z, or leave null when budget alerts are disabled."
  }
}
variable "extra_origins" {
  type    = list(string)
  default = []
  validation {
    condition     = alltrue([for origin in var.extra_origins : can(regex("^https://[A-Za-z0-9.-]+(:[0-9]+)?$", origin))])
    error_message = "Extra origins must be HTTPS origins without paths or trailing slashes."
  }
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
    condition     = var.account_ledger == "" || can(regex("^https://[a-z0-9]{3,24}\\.blob\\.core\\.windows\\.net$", var.account_ledger))
    error_message = "Use the appropriate account ledger destination for this deployment."
  }
}

variable "foundry_region" {
  type        = string
  default     = "eastus2"
  description = "Region for the Foundry account, project and model. Check model/SKU availability."
}

variable "model_id" {
  type        = string
  default     = "gpt-4.1-mini"
  description = "Azure OpenAI model supporting Responses and structured outputs. Review lifecycle before apply."
}

variable "model_version" {
  type        = string
  default     = "2025-04-14"
  description = "Explicit model version; review upgrades with fictional document evaluations."
}

variable "model_sku" {
  type        = string
  default     = "GlobalStandard"
  description = "Pay-per-token deployment; GlobalStandard may process outside the account region."
  validation {
    condition     = contains(["GlobalStandard", "DataZoneStandard", "Standard"], var.model_sku)
    error_message = "Invalid model_sku; see the variable description and deployment guide."
  }
}

variable "model_capacity" {
  type        = number
  default     = 30
  description = "Quota allocation in model/SKU-specific units, not prepaid inference or a spending cap."
  validation {
    condition     = var.model_capacity >= 1 && floor(var.model_capacity) == var.model_capacity
    error_message = "Invalid model_capacity; see the variable description and deployment guide."
  }
}

variable "function_memory_mb" {
  type        = number
  default     = 512
  description = "Small baseline for this I/O-bound API; benchmark 2048 MB for heavier concurrency."
  validation {
    condition     = contains([512, 2048, 4096], var.function_memory_mb)
    error_message = "Invalid function_memory_mb; see the variable description and deployment guide."
  }
}

variable "maximum_instance_count" {
  type        = number
  default     = 40
  description = "Flex Consumption scale ceiling; does not limit token spending."
  validation {
    condition     = var.maximum_instance_count >= 40 && var.maximum_instance_count <= 1000 && floor(var.maximum_instance_count) == var.maximum_instance_count
    error_message = "Invalid maximum_instance_count; see the variable description and deployment guide."
  }
}

variable "http_concurrency" {
  type        = number
  default     = 4
  description = "Per-instance HTTP concurrency; keep aligned with model quota."
  validation {
    condition     = var.http_concurrency >= 1 && var.http_concurrency <= 32 && floor(var.http_concurrency) == var.http_concurrency
    error_message = "Invalid http_concurrency; see the variable description and deployment guide."
  }
}

variable "ai_timeout_ms" {
  type        = number
  default     = 75000
  description = "Single model call deadline below the two-minute Function execution limit."
  validation {
    condition     = var.ai_timeout_ms >= 5000 && var.ai_timeout_ms <= 100000 && floor(var.ai_timeout_ms) == var.ai_timeout_ms
    error_message = "Invalid ai_timeout_ms; see the variable description and deployment guide."
  }
}

variable "ai_max_output_tokens" {
  type        = number
  default     = 7500
  description = "Maximum billed output-token opportunity per request; actual output may be smaller."
  validation {
    condition     = var.ai_max_output_tokens >= 1000 && var.ai_max_output_tokens <= 16000 && floor(var.ai_max_output_tokens) == var.ai_max_output_tokens
    error_message = "Invalid ai_max_output_tokens; see the variable description and deployment guide."
  }
}

variable "log_daily_quota_gb" {
  type        = number
  default     = 0.1
  description = "Log Analytics ingestion cap in GB/day. Reaching it can drop diagnostic records."
  validation {
    condition     = var.log_daily_quota_gb >= 0.023 && var.log_daily_quota_gb <= 10
    error_message = "Invalid log_daily_quota_gb; see the variable description and deployment guide."
  }
}

variable "external_identity" {
  description = "Optional Entra External ID customer tenant and Folio application."
  type = object({
    host      = string
    tenant_id = string
    client_id = string
  })
  default = null

  validation {
    condition = var.external_identity == null ? true : (
      can(regex("^[a-z0-9][a-z0-9-]*[.]ciamlogin[.]com$", var.external_identity.host)) &&
      alltrue([for id in [var.external_identity.tenant_id, var.external_identity.client_id] :
        can(regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", id))
      ]) &&
      lower(var.external_identity.tenant_id) != lower(var.tenant_id)
    )
    error_message = "Use the lowercase ciamlogin.com host, distinct external tenant UUID and external application client UUID."
  }
}
