$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot '../publish.ps1'), [ref]$null, [ref]$parseErrors)
if ($parseErrors) { throw ($parseErrors | Out-String) }
$helper = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-AzJson' }, $true)
# Load only the local CLI wrapper, never the publishing script's commands.
. ([scriptblock]::Create($helper.Extent.Text))
function az {
    $script:captured = @($args)
    $global:LASTEXITCODE = 0
    '{"ok":true}'
}
$expected = @('functionapp', 'deployment', 'source', 'config-zip', '--src', 'C:/fictional folder/api.zip', '--only-show-errors', '--output', 'json')
$result = Invoke-AzJson -Arguments @('functionapp', 'deployment', 'source', 'config-zip', '--src', 'C:/fictional folder/api.zip')
if (-not $result.ok -or ($script:captured -join '|') -ne ($expected -join '|')) { throw 'Azure CLI arguments were truncated or split.' }
$calls = $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq 'Invoke-AzJson' }, $true)
foreach ($call in $calls) {
    $named = @($call.CommandElements | Where-Object { $_ -is [System.Management.Automation.Language.CommandParameterAst] -and $_.ParameterName -eq 'Arguments' })
    if ($named.Count -ne 1) { throw 'Publisher callers must bind the complete Arguments array explicitly.' }
}
function az { $global:LASTEXITCODE = 23 }
$failed = $false
try { Invoke-AzJson -Arguments @('account', 'show') | Out-Null } catch { $failed = $true }
if (-not $failed) { throw 'Azure CLI errors must stop publication.' }
Write-Output 'Publisher argument binding and CLI failure checks passed without cloud calls.'
