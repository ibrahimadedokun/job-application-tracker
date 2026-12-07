[CmdletBinding()]
param([switch] $SkipBuild, [string] $OutputsFile)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$blazorRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$artifacts = Join-Path $blazorRoot '.local/azure-foundry'
New-Item -ItemType Directory -Force -Path $artifacts | Out-Null

function Invoke-AzJson([string[]] $Arguments) {
    $result = & az @Arguments --only-show-errors --output json
    if ($LASTEXITCODE -ne 0) { throw "Azure CLI failed: $($Arguments[0]) $($Arguments[1])." }
    if ($result) { return ($result | Out-String | ConvertFrom-Json) }
}

if ($OutputsFile) {
    $raw = Get-Content -LiteralPath $OutputsFile -Raw
} else {
    $raw = & terraform "-chdir=$PSScriptRoot" output -json deployment
    if ($LASTEXITCODE -ne 0) { throw 'Apply the Terraform plan in this directory before publishing.' }
}
$deployment = ($raw | Out-String | ConvertFrom-Json)
if ($deployment.cloud -ne 'blazor-azure-foundry') { throw 'Expected outputs from the independent Blazor installation.' }
$release = $deployment.release
$account = Invoke-AzJson -Arguments @('account', 'show')
if ($account.id -ne $release.subscription_id -or $account.tenantId -ne $release.tenant_id) {
    throw 'Select the subscription and tenant from this Terraform state in Azure CLI before publishing.'
}
$version = Invoke-AzJson -Arguments @('version')
if ([version]$version.'azure-cli' -lt [version]'2.80.0') { throw 'Azure CLI 2.80.0 or newer is required for Flex Consumption deployment.' }
$outputsFile = Join-Path $artifacts 'deployment.json'
[IO.File]::WriteAllText($outputsFile, ($deployment | ConvertTo-Json -Depth 20))

Push-Location $blazorRoot
try {
    $buildArguments = @('infra/azure-foundry/package.mjs', '--outputs', $outputsFile)
    if ($SkipBuild) { $buildArguments += '--skip-build' }
    & node @buildArguments
    if ($LASTEXITCODE -ne 0) { throw 'Blazor Azure packaging failed.' }
    & node infra/azure-foundry/verify.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Package verification failed.' }
    $zip = Join-Path $artifacts 'api.zip'
    Compress-Archive -Path (Join-Path $artifacts 'api/*') -DestinationPath $zip -Force
    Invoke-AzJson -Arguments @('functionapp', 'deployment', 'source', 'config-zip', '--resource-group', $release.resource_group, '--name', $release.api_name, '--src', $zip, '--build-remote', 'false') | Out-Null
    $previousToken = $env:SWA_CLI_DEPLOYMENT_TOKEN
    try {
        $secrets = Invoke-AzJson -Arguments @('staticwebapp', 'secrets', 'list', '--resource-group', $release.resource_group, '--name', $release.web_name)
        $env:SWA_CLI_DEPLOYMENT_TOKEN = $secrets.properties.apiKey
        & npx --yes '@azure/static-web-apps-cli@2.1.0' deploy (Join-Path $artifacts 'web') --swa-config-location (Join-Path $artifacts 'web') --env production --no-use-keychain
        if ($LASTEXITCODE -ne 0) { throw 'Blazor static-site publishing failed.' }
    } finally {
        $env:SWA_CLI_DEPLOYMENT_TOKEN = $previousToken
        $secrets = $null
    }
    Write-Host "Published Blazor: $($deployment.web_url)"
} finally { Pop-Location }
