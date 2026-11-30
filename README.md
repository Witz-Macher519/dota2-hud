# Dota 2 观战 HUD 社区版

从原项目 1.6.2 拆出的独立开发基线，版本从 0.1.0 开始。依然使用原来的 HUD、暂停计时、战队库和单场记录逻辑。社区版由自己的 Git 仓库维护，原项目数据未迁入。

## 本地运行

安装 Node.js 20 或更新版本。在此目录运行 `npm start`，打开 [HUD 控制台](http://127.0.0.1:31985/control)。OBS 的浏览器源可指向 `/hud`、`/teams/radiant`、`/teams/dire`、`/win-probability` 或 `/pause-timer`，使用同一个本机地址。

要接收游戏数据，可运行 `powershell -ExecutionPolicy Bypass -File scripts/install-gsi.ps1`，然后重启 Dota 2。安装脚本创建社区版专用 GSI 文件，使用 31985 端口。

桌面模式使用 Electron。先运行 `powershell -ExecutionPolicy Bypass -File scripts/build-window-monitor.ps1` 编译 Windows 窗口检测程序，再停止已运行的网页模式并运行 `npx electron .`。默认覆盖显隐快捷键为 Ctrl+Shift+F11。网页模式将数据保存到本目录的 `data`，桌面模式保存到 `%APPDATA%\Dota2CommunityHUD\data`。

## 开发

运行 `npm test`。HTTP 测试需要能连接本机临时端口。

这份基线的比赛记录保留 Match ID、队名和结果。选手 Steam ID、位置、英雄快照与 GitHub Releases 更新留待后续开发。

英雄图片仅供当前本机副本预览，已排除在 Git 跟踪范围之外。没有图片时仍可运行文字和数值面板。公开发布前需确认源码许可证和素材授权。
