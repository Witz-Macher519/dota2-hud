# Dota 2 观战 HUD 社区版

由拾肆丶维护的 Dota 2 观战工具，提供战场数据、战队信息、暂停计时、比赛记录及 OBS 透明覆盖。社区版从原项目 1.6.2 独立开发，代码使用 ChatGPT 辅助编写。

## 本地运行

安装 Node.js 20 或更新版本。在此目录运行 `npm start`，打开 [HUD 控制台](http://127.0.0.1:31985/control)。OBS 只需添加一个浏览器源，宽高与「HUD 布局」中选中的分辨率一致（默认 `2560 × 1440`，也支持 4K 和 1080p），地址为 [透明 HUD](http://127.0.0.1:31985/overlay)。在「HUD 布局」拖动或缩放组件，保存后输出实时同步。游戏截图只做编辑参照，不会出现在透明输出中。

要接收游戏数据，可运行 `powershell -ExecutionPolicy Bypass -File scripts/install-gsi.ps1`，然后重启 Dota 2。安装脚本创建社区版专用 GSI 文件，使用 31985 端口。

桌面模式使用 Electron。先运行 `powershell -ExecutionPolicy Bypass -File scripts/build-window-monitor.ps1` 编译 Windows 窗口检测程序，再停止已运行的网页模式并运行 `npx electron .`。默认覆盖显隐快捷键为 Ctrl+Shift+F11。网页模式将数据保存到本目录的 `data`，桌面模式保存到 `%APPDATA%\Dota2CommunityHUD\data`。

## 开发

运行 `npm test`。HTTP 测试需要能连接本机临时端口。

## 比赛记录

「比赛记录」保存观战比赛。识别出的录像放在可展开的「录像记录」里。若游戏未提供足够信息区分来源，可在记录的「更正」表单中选择「录像」。

「场上队伍」可读取 Dota 2 队名、手动修正本场队名，以及上传并保存当前识别到的战队队标。

## 许可证

项目源码采用 [MIT 许可证](LICENSE)，版权署名为拾肆丶。Dota 2 的游戏图标和截图等第三方素材适用各自权利人的条款。Electron 和 Chromium 的许可文件随桌面运行时附带。
