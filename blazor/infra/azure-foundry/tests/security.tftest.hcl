mock_provider "azapi" {}
mock_provider "azuread" {}
override_resource {
  target          = azapi_resource.workspace
  override_during = plan
  values          = { id = "/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/test/providers/Microsoft.OperationalInsights/workspaces/operations" }
}
variables {
  subscription_id = "11111111-1111-4111-8111-111111111111"
  tenant_id       = "22222222-2222-4222-8222-222222222222"
}
override_resource {
  target          = azapi_resource.identity
  override_during = plan
  values = {
    id     = "/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/test/providers/Microsoft.ManagedIdentity/userAssignedIdentities/test"
    output = { properties = { principalId = "33333333-3333-4333-8333-333333333333", clientId = "44444444-4444-4444-8444-444444444444" } }
  }
}

override_resource {
  target          = azapi_resource.storage
  override_during = plan
  values          = { id = "/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/test/providers/Microsoft.Storage/storageAccounts/teststorage" }
}
override_resource {
  target          = azapi_resource.web
  override_during = plan
  values          = { id = "/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/test/providers/Microsoft.Web/staticSites/test", output = { properties = { defaultHostname = "test.azurestaticapps.net" } } }
}
override_resource {
  target          = azapi_resource.api
  override_during = plan
  values          = { id = "/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/test/providers/Microsoft.Web/sites/test", output = { properties = { defaultHostName = "test.azurewebsites.net" } } }
}
run "cheap_private_managed_defaults" {
  command = plan
  assert {
    condition     = local.prefix == "folio-dev-blazor-foundry" && output.deployment.cloud == "blazor-azure-foundry" && output.deployment.runtime_config.aiProvider == "foundry" && azapi_resource.group.tags.application == "folio-blazor-foundry"
    error_message = "Use the independent Blazor namespace, output marker and Foundry runtime configuration."
  }
  assert {
    condition     = azapi_resource.identity.location == "eastus2" && azapi_resource.api.location == "eastus2" && azapi_resource.storage.location == "eastus2" && azapi_resource.web.location == "eastus2"
    error_message = "Use supported backend and static-hosting regions independently."
  }
  assert {
    condition     = azapi_resource.storage.body.sku.name == "Standard_LRS" && !azapi_resource.storage.body.properties.allowBlobPublicAccess && !azapi_resource.storage.body.properties.allowSharedKeyAccess && azapi_resource.storage.body.properties.supportsHttpsTrafficOnly
    error_message = "Use private LRS storage with HTTPS and no shared keys."
  }
  assert {
    condition     = azapi_resource.web.body.sku.name == "Free" && azapi_resource.plan.body.sku.name == "FC1" && azapi_resource.api.body.properties.functionAppConfig.scaleAndConcurrency.instanceMemoryMB == 512 && !can(azapi_resource.api.body.properties.functionAppConfig.scaleAndConcurrency.alwaysReady)
    error_message = "Keep free static hosting and scale-to-zero Functions."
  }
  assert {
    condition     = azapi_resource.api.body.properties.httpsOnly && azapi_resource.api.body.properties.functionAppConfig.deployment.storage.authentication.type == "UserAssignedIdentity"
    error_message = "Use HTTPS and managed identity for storage."
  }
  assert {
    condition     = azuread_application_registration.browser.requested_access_token_version == 2 && azuread_application_registration.browser.sign_in_audience == "AzureADMyOrg" && azuread_application_permission_scope.api.value == "access_as_user"
    error_message = "Use single-tenant Entra authentication with v2 API access tokens."
  }
  assert {
    condition     = azapi_resource.storage_lock.body.properties.level == "CanNotDelete" && azapi_update_resource.blobs.body.properties.deleteRetentionPolicy.days == 7 && !azapi_update_resource.blobs.body.properties.isVersioningEnabled && endswith(azapi_update_resource.blobs.resource_id, "/blobServices/default")
    error_message = "Keep explicit data protection and bounded soft-delete retention."
  }
  assert {
    condition     = alltrue([for setting in azapi_resource.api.body.properties.siteConfig.appSettings : !can(regex("KEY$|SECRET$|CONNECTION_STRING$", setting.name))])
    error_message = "Do not configure runtime credential secrets."
  }
}

run "retain_existing_resource_group_location" {
  command = plan
  variables { resource_group_region = "westeurope" }
  assert {
    condition     = azapi_resource.group.location == "westeurope" && azapi_resource.api.location == "eastus2"
    error_message = "Moving uncreated workloads must not relocate the existing resource group."
  }
}

override_resource {
  target          = azapi_resource.foundry
  override_during = plan
  values          = { id = "/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/test/providers/Microsoft.CognitiveServices/accounts/testfoundry" }
}
override_resource {
  target          = azapi_resource.project
  override_during = plan
  values = {
    id     = "/subscriptions/11111111-1111-4111-8111-111111111111/resourceGroups/test/providers/Microsoft.CognitiveServices/accounts/testfoundry/projects/folio"
    output = { identity = { principalId = "77777777-7777-4777-8777-777777777777" } }
  }
}
run "foundry_model_identity_and_cost_controls" {
  command = plan
  assert {
    condition     = azapi_resource.foundry.body.properties.disableLocalAuth && azapi_resource.foundry.body.properties.allowProjectManagement && azapi_resource.model.body.sku.name == "GlobalStandard" && azapi_resource.model.body.sku.capacity == 30
    error_message = "Foundry must use keyless consumption inference, with bounded quota allocation."
  }
  assert {
    condition     = alltrue([for role in azapi_resource.ai_roles : role.parent_id == azapi_resource.foundry.id]) && azapi_resource.ai_roles["project"].body.properties.principalId == azapi_resource.project.output.identity.principalId
    error_message = "Both API and project identities need access to this Foundry account's model."
  }
  assert {
    condition     = { for setting in azapi_resource.api.body.properties.siteConfig.appSettings : setting.name => setting.value }["FOUNDRY_TIMEOUT_MS"] == "75000" && { for setting in azapi_resource.api.body.properties.siteConfig.appSettings : setting.name => setting.value }["FOUNDRY_MAX_OUTPUT_TOKENS"] == "7500"
    error_message = "Pass the configured model deadline and token ceiling to the Function."
  }
  assert {
    condition     = azapi_resource.function_diagnostics.body.properties.workspaceId == azapi_resource.workspace.id && azapi_resource.workspace.body.properties.workspaceCapping.dailyQuotaGb == 0.1 && azapi_resource.workspace.body.properties.retentionInDays == 30
    error_message = "Retain bounded Function diagnostics in the dedicated workspace."
  }
}
run "reject_provisioned_model_billing" {
  command = plan
  variables { model_sku = "ProvisionedManaged" }
  expect_failures = [var.model_sku]
}
run "reject_deadline_beyond_function_budget" {
  command = plan
  variables { ai_timeout_ms = 120000 }
  expect_failures = [var.ai_timeout_ms]
}
run "reject_unbounded_token_limit" {
  command = plan
  variables { ai_max_output_tokens = 100000 }
  expect_failures = [var.ai_max_output_tokens]
}

run "github_publisher_is_restricted_to_main_and_hosting_resources" {
  command = plan
  variables {
    github_repository   = "example/repository"
    github_oidc_subject = "repo:example@123/repository@456:ref:refs/heads/main"
  }
  assert {
    condition     = azuread_application_federated_identity_credential.github[0].subject == var.github_oidc_subject && length(azuread_application_federated_identity_credential.github[0].audiences) == 1 && contains(azuread_application_federated_identity_credential.github[0].audiences, "api://AzureADTokenExchange")
    error_message = "The publisher must trust the exact repository main branch and Azure token audience."
  }
  assert {
    condition     = keys(azapi_resource.github_publish_roles) == ["api", "web"] && azapi_resource.github_publish_roles["api"].parent_id == azapi_resource.api.id && azapi_resource.github_publish_roles["web"].parent_id == azapi_resource.web.id
    error_message = "Publishing access must be scoped only to this Function and Static Web App."
  }
}

run "reject_github_trust_for_other_branches" {
  command = plan
  variables {
    github_repository   = "example/repository"
    github_oidc_subject = "repo:example/repository:ref:refs/heads/untrusted"
  }
  expect_failures = [var.github_oidc_subject]
}
