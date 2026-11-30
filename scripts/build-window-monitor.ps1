$ErrorActionPreference = 'Stop'
$desktop = Join-Path (Split-Path -Parent $PSScriptRoot) 'desktop'
$compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) {
    $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $compiler)) { throw '找不到 Windows .NET Framework C# 编译器。' }
& $compiler /nologo "/out:$desktop\window-monitor.exe" "$desktop\window-monitor.cs"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
