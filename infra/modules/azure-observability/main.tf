terraform {
  required_providers {
    azapi = { source = "Azure/azapi" }
  }
}

variable "name" { type = string }
variable "resource_group_id" { type = string }
variable "function_id" { type = string }
variable "region" { type = string }
variable "tags" { type = map(string) }

resource "azapi_resource" "workspace" {
  type      = "Microsoft.OperationalInsights/workspaces@2023-09-01"
  name      = var.name
  parent_id = var.resource_group_id
  location  = var.region
  tags      = var.tags
  body = { properties = {
    sku              = { name = "PerGB2018" }
    retentionInDays  = 30
    workspaceCapping = { dailyQuotaGb = 1 }
    features         = { disableLocalAuth = true, enableLogAccessUsingOnlyResourcePermissions = true }
  } }
}

resource "azapi_resource" "function_diagnostics" {
  type      = "Microsoft.Insights/diagnosticSettings@2021-05-01-preview"
  name      = "folio-operations"
  parent_id = var.function_id
  body = { properties = {
    workspaceId                 = azapi_resource.workspace.id
    logAnalyticsDestinationType = "Dedicated"
    logs                        = [{ category = "FunctionAppLogs", enabled = true }]
    metrics                     = [{ category = "AllMetrics", enabled = true }]
  } }
}
