output "deployment" {
  value = {
    cloud   = "blazor-azure-foundry"
    web_url = local.web_url
    runtime_config = {
      externalIdentity = var.external_identity == null ? null : {
        authority = "https://${var.external_identity.host}/${var.external_identity.tenant_id}/v2.0"
        clientId  = var.external_identity.client_id
        scope     = "openid profile email api://${var.external_identity.client_id}/access_as_user"
      }
      privacyUrl = var.privacy_url
      local      = false
      provider   = "azure"
      aiProvider = "foundry"
      apiUrl     = "https://${azapi_resource.api.output.properties.defaultHostName}"
      authority  = "https://login.microsoftonline.com/${var.tenant_id}/v2.0"
      clientId   = azuread_application_registration.browser.client_id
      scope      = "openid profile email api://${azuread_application_registration.browser.client_id}/access_as_user"
    }
    release = {
      extra_origins   = var.extra_origins
      resource_group  = azapi_resource.group.name
      api_name        = azapi_resource.api.name
      web_name        = azapi_resource.web.name
      subscription_id = var.subscription_id
      tenant_id       = var.tenant_id
    }
  }
}

output "foundry" {
  value = { account_name = azapi_resource.foundry.name, project_endpoint = local.project_endpoint, model_deployment = azapi_resource.model.name, region = var.foundry_region, log_workspace_id = azapi_resource.workspace.id }
}
