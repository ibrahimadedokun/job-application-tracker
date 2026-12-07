[CmdletBinding()]
param(
    [Parameter(Mandatory)][guid] $SubscriptionId,
    [Parameter(Mandatory)][guid] $TenantId,
    [string] $Region = 'eastus2',
    [string] $FoundryRegion = 'eastus2',
    [string] $ModelId = 'gpt-4.1-mini',
    [string] $ModelVersion = '2025-04-14',
    [ValidateSet('GlobalStandard', 'DataZoneStandard', 'Standard')][string] $ModelSku = 'GlobalStandard'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
foreach ($tool in @('terraform', 'az', 'node', 'npm')) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "Install $tool before deployment." }
}
function Invoke-AzJson([string[]] $Arguments) {
    $raw = & az @Arguments --only-show-errors --output json
    if ($LASTEXITCODE -ne 0) { throw "Azure read failed: $($Arguments[0]) $($Arguments[1])." }
    if ($raw) { return ($raw | Out-String | ConvertFrom-Json) }
}
$account = Invoke-AzJson -Arguments @('account', 'show')
if ($account.id -ne $SubscriptionId.ToString() -or $account.tenantId -ne $TenantId.ToString()) {
    throw 'Select the subscription and tenant from terraform.tfvars before deployment.'
}
$version = Invoke-AzJson -Arguments @('version')
if ([version]$version.'azure-cli' -lt [version]'2.80.0') { throw 'Upgrade Azure CLI to 2.80.0 or newer.' }
$locations = @(Invoke-AzJson -Arguments @('functionapp', 'list-flexconsumption-locations'))
if ($Region -notin @($locations | ForEach-Object { $_.name })) { throw "Flex Consumption is not advertised in $Region." }
$models = @(Invoke-AzJson -Arguments @('cognitiveservices', 'model', 'list', '--location', $FoundryRegion))
$matching = @($models | Where-Object { $_.model.name -eq $ModelId -and $_.model.version -eq $ModelVersion -and $ModelSku -in @($_.model.skus | ForEach-Object { $_.name }) })
if ($matching.Count -eq 0) { throw "Model/version/SKU not advertised in $FoundryRegion. Check availability before applying." }
Write-Host 'Read-only account, Flex-region and model-catalog checks passed.'
Write-Host 'These checks do not prove remaining quota, model eligibility, Entra permissions or successful inference.'
