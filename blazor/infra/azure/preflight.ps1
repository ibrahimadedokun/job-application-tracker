[CmdletBinding()]
param(
    [Parameter(Mandatory)][guid] $SubscriptionId,
    [Parameter(Mandatory)][guid] $TenantId,
    [Parameter(Mandatory)][ValidatePattern('^[0-9]{12}$')][string] $AwsAccountId,
    [string] $ExistingOidcProviderArn = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
foreach ($tool in @('terraform', 'az', 'aws', 'node', 'npm')) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "Install $tool before deployment." }
}
$azureRaw = & az account show --only-show-errors --output json
if ($LASTEXITCODE -ne 0) { throw 'Sign into Azure CLI first.' }
$azure = $azureRaw | Out-String | ConvertFrom-Json
if ($azure.id -ne $SubscriptionId.ToString() -or $azure.tenantId -ne $TenantId.ToString()) { throw 'Azure CLI account/tenant does not match the intended Blazor installation.' }
$awsRaw = & aws sts get-caller-identity --output json
if ($LASTEXITCODE -ne 0) { throw 'Authenticate the intended AWS profile first.' }
$awsAccount = $awsRaw | Out-String | ConvertFrom-Json
if ($awsAccount.Account -ne $AwsAccountId) { throw 'AWS CLI account does not match the intended Blazor installation.' }
$providersRaw = & aws iam list-open-id-connect-providers --output json
if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect AWS OIDC providers. Check IAM read permissions.' }
$providers = $providersRaw | Out-String | ConvertFrom-Json
$issuerSuffix = "oidc-provider/sts.windows.net/$($TenantId.ToString())"
$matching = @($providers.OpenIDConnectProviderList | Where-Object { $_.Arn.TrimEnd('/').EndsWith($issuerSuffix) })
if ($matching.Count -gt 0 -and $ExistingOidcProviderArn -eq '') {
    throw 'This AWS account already has an OIDC provider for the Entra tenant. Use a separate AWS account/tenant for complete isolation, or follow the documented read-only OIDC reuse procedure. Do not import it into this stack.'
}
if ($ExistingOidcProviderArn -ne '' -and $ExistingOidcProviderArn -notin @($matching | ForEach-Object { $_.Arn })) { throw 'The supplied OIDC provider must exist in this AWS account and match the Entra tenant issuer.' }
Write-Host 'Account and issuer checks passed. No resources were changed. Region eligibility, directory permissions, quota and Bedrock model access still need verification before apply.'
