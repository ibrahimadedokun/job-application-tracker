[CmdletBinding()]
param(
    [Parameter(Mandatory)][string] $ResourceGroup,
    [switch] $Publish
)
. (Join-Path $PSScriptRoot '../azure/common.ps1')
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Push-Location $root
try {
    $account = Invoke-AzJson -Arguments @('account', 'show')
    $resources = @(Invoke-AzJson -Arguments @('resource', 'list', '--resource-group', $ResourceGroup))
    $web = @($resources | Where-Object type -EQ 'Microsoft.Web/staticSites')
    $api = @($resources | Where-Object { $_.type -eq 'Microsoft.Web/sites' -and $_.kind -like '*functionapp*' })
    if ($web.Count -ne 1 -or $api.Count -ne 1) {
        throw 'Expected exactly one Static Web App and one Function in the selected combo resource group.'
    }
    $webDetails = Invoke-AzJson -Arguments @('resource', 'show', '--ids', $web[0].id, '--api-version', '2024-11-01')
    $apiDetails = Invoke-AzJson -Arguments @('resource', 'show', '--ids', $api[0].id, '--api-version', '2024-11-01')
    $settings = @{}
    foreach ($setting in (Invoke-AzJson -Arguments @('functionapp', 'config', 'appsettings', 'list', '--resource-group', $ResourceGroup, '--name', $api[0].name))) {
        $settings[$setting.name] = $setting.value
    }
    if ($settings.ENTRA_TENANT_ID -ne $account.tenantId -or
        !$settings.ENTRA_CLIENT_ID -or !$settings.AWS_ROLE_ARN -or
        !$settings.BEDROCK_MODEL_ID -or !$settings.AWS_TOKEN_SCOPE -or
        !$webDetails.properties.defaultHostname -or !$apiDetails.properties.defaultHostName) {
        throw 'Live resources do not describe a complete combo deployment in the signed-in tenant.'
    }
    # Recover only public publishing metadata. Never serialize application settings,
    # credentials or a guessed Terraform configuration/state.
    $deployment = @{
        cloud = 'combo'
        web_url = "https://$($webDetails.properties.defaultHostname)"
        federation_audience = $settings.AWS_TOKEN_SCOPE -replace '/\.default$', ''
        runtime_config = @{
            local = $false
            provider = 'azure'
            apiUrl = "https://$($apiDetails.properties.defaultHostName)"
            authority = "https://login.microsoftonline.com/$($account.tenantId)/v2.0"
            clientId = $settings.ENTRA_CLIENT_ID
            scope = "openid profile email api://$($settings.ENTRA_CLIENT_ID)/access_as_user"
        }
        release = @{
            resource_group = $ResourceGroup
            api_name = $api[0].name
            web_name = $web[0].name
            subscription_id = $account.id
            tenant_id = $account.tenantId
        }
    }
    $artifacts = Join-Path $root ".local/recovered/$($account.id)/$ResourceGroup"
    New-Item -ItemType Directory -Path $artifacts -Force | Out-Null
    $outputsFile = Join-Path $artifacts 'outputs.json'
    $deployment | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $outputsFile -Encoding utf8NoBOM
    $deployment.runtime_config | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $artifacts 'runtime-config.json') -Encoding utf8NoBOM
    Write-Host "Recovered publishing metadata: $outputsFile"
    Write-Host "Existing site: $($deployment.web_url)"
    Write-Host 'Infrastructure updates still require the original Terraform state and deployment.json.'
    if ($Publish) {
        & npm test
        if ($LASTEXITCODE -ne 0) { throw 'Application tests failed.' }
        & (Join-Path $PSScriptRoot '../azure/publish.ps1') -OutputsFile $outputsFile -Artifacts $artifacts
        Write-Host "Published combo: $($deployment.web_url)"
    }
} finally {
    Pop-Location
}
