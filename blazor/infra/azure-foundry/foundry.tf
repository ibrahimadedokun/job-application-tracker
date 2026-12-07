resource "azapi_resource" "foundry" {
  type      = "Microsoft.CognitiveServices/accounts@2025-06-01"
  name      = local.foundry_name
  parent_id = azapi_resource.group.id
  location  = var.foundry_region
  tags      = local.tags
  identity { type = "SystemAssigned" }
  body = {
    kind = "AIServices"
    sku  = { name = "S0" }
    properties = {
      customSubDomainName    = local.foundry_name
      allowProjectManagement = true
      disableLocalAuth       = true
      publicNetworkAccess    = "Enabled"
    }
  }
}
resource "azapi_resource" "project" {
  # Cognitive Services serializes model/project changes on their parent account.
  depends_on = [azapi_resource.model]
  type       = "Microsoft.CognitiveServices/accounts/projects@2025-06-01"
  name       = "folio"
  parent_id  = azapi_resource.foundry.id
  location   = var.foundry_region
  identity { type = "SystemAssigned" }
  response_export_values = ["identity.principalId"]
  body                   = { properties = { displayName = "Folio tailoring", description = "Private CV and cover-letter inference." } }
}
resource "azapi_resource" "model" {
  type      = "Microsoft.CognitiveServices/accounts/deployments@2025-06-01"
  name      = "tailoring"
  parent_id = azapi_resource.foundry.id
  body = {
    sku = { name = var.model_sku, capacity = var.model_capacity }
    properties = {
      model                = { format = "OpenAI", name = var.model_id, version = var.model_version }
      versionUpgradeOption = "OnceCurrentVersionExpired"
    }
  }
}
resource "azapi_resource" "ai_roles" {
  for_each  = { api = azapi_resource.identity.output.properties.principalId, project = azapi_resource.project.output.identity.principalId }
  type      = "Microsoft.Authorization/roleAssignments@2022-04-01"
  name      = uuidv5("url", "${azapi_resource.foundry.id}/${each.value}/ai-user")
  parent_id = azapi_resource.foundry.id
  body = { properties = merge({
    roleDefinitionId = local.ai_role
    principalId      = each.value
  }, { principalType = "ServicePrincipal" }) }
}
