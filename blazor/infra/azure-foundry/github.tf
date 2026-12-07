variable "github_repository" {
  type        = string
  default     = ""
  description = "Optional owner/repo allowed to publish this installation from main through GitHub OIDC."
  validation {
    condition     = var.github_repository == "" || can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "Use owner/repository, or leave empty to disable GitHub deployment."
  }
}

variable "github_oidc_subject" {
  type        = string
  default     = null
  description = "Exact main-branch OIDC subject, including immutable owner/repo IDs when GitHub uses them."
  validation {
    condition     = var.github_oidc_subject == null ? true : replace(var.github_oidc_subject, "/@[0-9]+/", "") == "repo:${var.github_repository}:ref:refs/heads/main"
    error_message = "The OIDC subject must match github_repository and refs/heads/main."
  }
}

resource "azuread_application_registration" "github" {
  count            = var.github_repository == "" ? 0 : 1
  display_name     = "${local.prefix} GitHub publisher"
  sign_in_audience = "AzureADMyOrg"
}

resource "azuread_service_principal" "github" {
  count     = var.github_repository == "" ? 0 : 1
  client_id = azuread_application_registration.github[0].client_id
}

resource "azuread_application_federated_identity_credential" "github" {
  count          = var.github_repository == "" ? 0 : 1
  application_id = azuread_application_registration.github[0].id
  display_name   = "github-main"
  audiences      = ["api://AzureADTokenExchange"]
  issuer         = "https://token.actions.githubusercontent.com"
  subject        = coalesce(var.github_oidc_subject, "repo:${var.github_repository}:ref:refs/heads/main")
}

resource "azapi_resource" "github_publish_roles" {
  for_each  = var.github_repository == "" ? {} : { api = azapi_resource.api.id, web = azapi_resource.web.id }
  type      = "Microsoft.Authorization/roleAssignments@2022-04-01"
  name      = uuidv5("url", "${each.value}/${azuread_service_principal.github[0].object_id}/github-publisher")
  parent_id = each.value
  body = { properties = {
    roleDefinitionId = "${local.subscription}/providers/Microsoft.Authorization/roleDefinitions/b24988ac-6180-42a0-ab88-20f7382dd24c"
    principalId      = azuread_service_principal.github[0].object_id
    principalType    = "ServicePrincipal"
  } }
}

output "github_actions" {
  value = var.github_repository == "" ? null : {
    client_id       = azuread_application_registration.github[0].client_id
    tenant_id       = var.tenant_id
    subscription_id = var.subscription_id
    subject         = azuread_application_federated_identity_credential.github[0].subject
  }
}
