param([string]$GameRoot)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$source = Join-Path $projectRoot 'config\gamestate_integration_dota2_hud_community_31985.cfg'

function Normalize-GameRoot([string]$inputPath) {
    if ([string]::IsNullOrWhiteSpace($inputPath)) { return $null }
    $clean = $inputPath.Trim().Trim('"')
    if (-not (Test-Path -LiteralPath $clean -PathType Container)) { return $null }
    $resolved = (Resolve-Path -LiteralPath $clean).Path
    if (Test-Path -LiteralPath (Join-Path $resolved 'game\dota\cfg') -PathType Container) { return $resolved }
    if ((Split-Path $resolved -Leaf) -eq 'dota' -and (Test-Path -LiteralPath (Join-Path $resolved 'cfg') -PathType Container)) {
        return Split-Path (Split-Path $resolved -Parent) -Parent
    }
    return $null
}

if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing GSI config: $source" }

$candidates = [System.Collections.Generic.List[string]]::new()
if ($GameRoot) { $candidates.Add($GameRoot) }
$steamRoots = [System.Collections.Generic.List[string]]::new()
foreach ($entry in @(
    ${env:ProgramFiles(x86)}, $env:ProgramFiles,
    'C:\Program Files (x86)', 'C:\Program Files'
)) {
    if ($entry) { $steamRoots.Add((Join-Path $entry 'Steam')) }
}
if ($env:STEAM_ROOT) { $steamRoots.Add($env:STEAM_ROOT) }
foreach ($key in @('HKCU:\Software\Valve\Steam', 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam', 'HKLM:\SOFTWARE\Valve\Steam')) {
    $properties = Get-ItemProperty -Path $key -ErrorAction SilentlyContinue
    if ($properties) {
        foreach ($name in @('SteamPath', 'InstallPath')) {
            if ($properties.$name) { $steamRoots.Add($properties.$name) }
        }
    }
}
foreach ($drive in (Get-PSDrive -PSProvider FileSystem)) {
    foreach ($folder in @('SteamLibrary', 'Steam')) {
        $steamRoots.Add((Join-Path $drive.Root $folder))
    }
}

foreach ($steamRoot in @($steamRoots | Select-Object -Unique)) {
    $candidates.Add((Join-Path $steamRoot 'steamapps\common\dota 2 beta'))
    $librariesFile = Join-Path $steamRoot 'steamapps\libraryfolders.vdf'
    if (-not (Test-Path -LiteralPath $librariesFile -PathType Leaf)) { continue }
    foreach ($line in (Get-Content -LiteralPath $librariesFile)) {
        if ($line -match '"path"\s+"([^"]+)"') {
            $libraryRoot = $Matches[1].Replace('\\', '\')
            $candidates.Add((Join-Path $libraryRoot 'steamapps\common\dota 2 beta'))
        }
    }
}

$resolvedGameRoot = $null
foreach ($candidate in $candidates) {
    $resolvedGameRoot = Normalize-GameRoot $candidate
    if ($resolvedGameRoot) { break }
}

while (-not $resolvedGameRoot) {
    Write-Host '没有自动找到 Dota 2。请在 Steam 中打开 Dota 2 -> 管理 -> 浏览本地文件。' -ForegroundColor Yellow
    Write-Host '把弹出的 dota 2 beta 文件夹拖到这个窗口，按回车。直接按回车可取消。'
    $entered = Read-Host 'Dota 2 文件夹'
    if ([string]::IsNullOrWhiteSpace($entered)) { exit 1 }
    $resolvedGameRoot = Normalize-GameRoot $entered
    if (-not $resolvedGameRoot) { Write-Host '这不是 Dota 2 的游戏文件夹，请重试。' -ForegroundColor Yellow }
}

$destinationDir = Join-Path $resolvedGameRoot 'game\dota\cfg\gamestate_integration'
$destination = Join-Path $destinationDir 'gamestate_integration_dota2_hud_community_31985.cfg'
try {
    New-Item -ItemType Directory -Path $destinationDir -Force | Out-Null
    if (Test-Path -LiteralPath $destination -PathType Leaf) {
        if ((Get-FileHash -LiteralPath $source).Hash -eq (Get-FileHash -LiteralPath $destination).Hash) {
            Write-Host '配置已经是最新版，不需要重复安装。' -ForegroundColor Green
            Write-Host "位置：$destination"
            exit 0
        }
        Copy-Item -LiteralPath $destination -Destination "$destination.backup-before-community-hud" -Force
    }
    Copy-Item -LiteralPath $source -Destination $destination -Force
    Write-Host 'Dota 2 配置安装成功。' -ForegroundColor Green
    Write-Host "位置：$destination"
    Write-Host '如果 Dota 2 已经打开，请退出并重新启动游戏。'
} catch {
    Write-Host "安装失败：$($_.Exception.Message)" -ForegroundColor Red
    Write-Host '如果提示拒绝访问，请右键 install-gsi.cmd，选择“以管理员身份运行”后重试。'
    exit 1
}
