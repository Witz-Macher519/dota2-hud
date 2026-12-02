param(
    [Parameter(Mandatory = $true)][string]$RuntimeDirectory,
    [Parameter(Mandatory = $true)][string]$RuntimeExecutable
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$runtime = (Resolve-Path -LiteralPath $RuntimeDirectory).Path
$version = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Raw | ConvertFrom-Json).version
$name = "Dota2HUD-Community-v$version-win-x64"
$dist = Join-Path $project 'dist'
$destination = Join-Path $dist $name
if (Test-Path -LiteralPath $destination) { throw "已存在：$destination" }

& (Join-Path $PSScriptRoot 'build-window-monitor.ps1')
if ($LASTEXITCODE -ne 0) { throw '无法编译窗口检测程序' }
New-Item -ItemType Directory -Path $destination | Out-Null
$runtimeFiles = @(
    'chrome_100_percent.pak', 'chrome_200_percent.pak', 'd3dcompiler_47.dll',
    'dxcompiler.dll', 'dxil.dll', 'ffmpeg.dll', 'icudtl.dat', 'LICENSE', 'LICENSES.chromium.html',
    'resources.pak', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'version',
    'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll'
)
foreach ($file in $runtimeFiles) {
    Copy-Item -LiteralPath (Join-Path $runtime $file) -Destination $destination
}
Copy-Item -LiteralPath (Join-Path $runtime 'locales') -Destination $destination -Recurse
Copy-Item -LiteralPath (Join-Path $runtime $RuntimeExecutable) -Destination (Join-Path $destination 'Dota2HUD-Community.exe')

$app = Join-Path $destination 'resources\app'
New-Item -ItemType Directory -Path $app | Out-Null
Copy-Item -LiteralPath (Join-Path $project 'package.json') -Destination $app
Copy-Item -LiteralPath (Join-Path $project 'LICENSE') -Destination (Join-Path $destination 'LICENSE-HUD.txt')
# Copy only application files and the bundled artwork. Profiles and archives stay outside the package.
$appFiles = @{
    'public' = @('*.css', '*.html', '*.js', 'hud-nav-icons.svg', 'layout-reference.png', 'sponsor-wechat.jpg', 'sponsor-alipay.jpg')
    'public/heroes' = @('*.png')
    'public/hero-icons' = @('*.png')
    'public/items' = @('*.png')
    'public/upgrade-icons' = @('*.png')
    'src' = @('*.js')
    'desktop' = @('main.js', 'preload.js', 'rules.js', 'settings.html', 'settings.css', 'settings.js', 'tray.png', 'window-monitor.exe')
    'config' = @('gamestate_integration_dota2_hud_community_31985.cfg', 'hero-names-zh.json')
}
foreach ($directory in $appFiles.Keys) {
    $inputDirectory = Join-Path $project $directory
    if (-not (Test-Path -LiteralPath $inputDirectory -PathType Container)) { continue }
    $outputDirectory = Join-Path $app $directory
    New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
    foreach ($pattern in $appFiles[$directory]) {
        Get-ChildItem -LiteralPath $inputDirectory -File -Filter $pattern |
            Copy-Item -Destination $outputDirectory
    }
}
$installScripts = Join-Path $app 'scripts'
New-Item -ItemType Directory -Path $installScripts | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'install-gsi.ps1') -Destination $installScripts

@'
@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0resources\app\scripts\install-gsi.ps1"
pause
'@ | Set-Content -LiteralPath (Join-Path $destination 'install-gsi.cmd') -Encoding ascii
@'
Dota 2 观战 HUD · 社区版
维护者 拾肆丶

1. 先完整解压整个压缩包。双击 Dota2HUD-Community.exe 即可打开桌面控制台。
2. 只看界面和编辑布局时，不必打开 Dota 2。
3. 要接收观战数据，双击 install-gsi.cmd 安装本版游戏配置。如果游戏已打开，请重启 Dota 2。
4. OBS 只添加一个浏览器源，地址 http://127.0.0.1:31985/overlay，宽高应与「HUD 布局」页一致。
5. 在「比赛记录」查看观战档案。点开「录像记录」可查看已归档的录像，也可在「更正」中调整记录来源。
6. 新版设置和记录存放在 %APPDATA%\Dota2CommunityHUD\data。更新时请保留此目录。

此包附带程序素材。比赛记录、日志和个人配置会在运行时保存在本机。
可执行文件需要同目录中的运行文件，请勿只移动 exe。
'@ | Set-Content -LiteralPath (Join-Path $destination '使用说明.txt') -Encoding utf8BOM
Write-Output $destination
