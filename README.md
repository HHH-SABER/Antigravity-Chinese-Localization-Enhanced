# Antigravity 中文汉化与增强套件 (Clean-Room Edition)

专为 **Google Antigravity Desktop（兼容适配 v2.40.0 / v2.40.1 / v2.41.1 / v2.43.0+）** 打造的**纯净无侵权源码补丁仓库**，基于开源社区 **[antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization)**（MIT 协议）进行二次增强，新增 **提示词增强插件（Prompt Enhancer）**、**AI 思考过程实时汉化** 及 **Windows 体验优化**。

> [!IMPORTANT]
> **版权合规与纯净仓库声明（Clean-Room Guarantee）**  
> 为严格避免侵犯 Google LLC 的专有软件版权，本公开仓库**不包含**任何官方 `extracted/` 目录、图标、第三方依赖或预编译的 `app.asar` / `app.asar.ready` 二进制包。所有汉化与增强脚本均以纯开源源码形式发布，仅在用户本地对已合法安装的 Google Antigravity 客户端进行解包、备份与就地注入。详见 [NOTICE.md](NOTICE.md) 与 [LICENSE](LICENSE)。

---

## 核心功能一览

1. **Antigravity v2.40.0–v2.43.0 全量界面汉化（继承上游 MIT 引擎）**
   - 覆盖主界面、5 小时滚动限流提示、规划模式、系统设置、安全沙盒、Remote SSH、Computer Use 桌面控制、原生菜单与托盘等核心模块，严格保持代码编辑器、用户输入与 AI 对话 Markdown 正文物理免疫；已同步上游最新 7,067 条词典与 821 组动态规则、PR #183/#186/#187/#192 护盾与 Command-ID 菜单翻译。
2. **Windows 专属体验优化**
   - 自动注入 `lang="zh-CN"` 与微软雅黑 UI 字体回退（不干扰等宽代码字体）；
   - Windows 系统托盘悬停实时显示运行中的智能体数量；
   - WSL / SSH 断连过渡页中文与字体优化，以及浏览器控制 / 桌面预览兜底错误提示汉化。
3. **内置提示词增强插件（Prompt Enhancer）**
   - 在对话输入框旁自动挂载 **✨** 按钮（快捷键 `Ctrl+Shift+E` / `Cmd+Shift+E`），支持一键润色并支持 **↺** 无损撤销（`Ctrl+Shift+X` 重置状态）；
   - 支持 **DeepSeek、Google Gemini、智谱 BigModel、硅基流动、OpenAI 兼容接口、本地 Ollama 及本地无鉴权回环接口**（如 `127.0.0.1` / `localhost` 下的 Strata `Qwen4-35B-A3B`、llama.cpp、LM Studio）；
   - 优先使用 Electron `net.fetch` 自动遵循 Windows 系统代理（无需 TUN 模式即可直达 Gemini / OpenAI），同时对本地回环接口直连；
   - 支持自动 / 编程 / 调试 / 架构 / 专业英文 / 自定义 System Prompt，并自动剥离思考标签与套话。
4. **AI 思考过程实时汉化（Thinking Process Translator）**
   - 在每条思考过程折叠按钮（如「思考了 4s」）旁挂载 **`译`** 按钮，调用已配置模型将英文思考链实时翻译为简体中文；
   - 使用安全纯 DOM Markdown 渲染（零 `innerHTML`），完整保留代码块、行内代码、路径、符号名与列表，并可随时点击 **`原文` / `译文`** 秒切；
   - 支持在 ✨ 设置面板勾选 **「自动翻译展开的思考过程」**，展开完成的英文思考链将自动静默翻译并缓存（中文内容自动跳过）。
5. **内置中文协作规则模板（`rules/AGENTS.md`）**
   - 内置面向 Antigravity 的全局协作与进度汇报规则模板（简体中文、第一人称队友口吻、每轮工具调用同步汇报、分阶段聚焦重点、大任务切片推进），并附带**按场景触发的资深顾问协作人设**（新需求/复杂/有风险时主动做合理性判断、遗漏补充、风险提示、大白话术语解释与渐进式提问确认，简单小事不硬凑模板）；
   - 双击 **`一键安装协作规则(AGENTS.md).bat`**（或执行 `npm run rules:install`）即可写入 `~/.gemini/config/AGENTS.md`，写入前如发现已有不同规则会自动生成带时间戳的 `.bak` 备份（可用 `npm run rules:restore` 一键还原）。
6. **内置 `mcp-cli-relay` 轻量插件管理器（工具箱 v2.43.3+）**
   - 工具箱内直接集成姊妹插件 `mcp-cli-relay`（`v0.8.2`）管理卡片：自动体检本机 `Python 3.10+` / `uvx` / `Git` 环境、给出清晰安装指引与一键复制命令、支持**自动推荐 / 本机 Python / `uvx` 免配**三种模式一键安装、在线更新与卸载；
   - 更新或切换模式时自动保护个性化 `mcp_config.json`（切换模式前自动备份 `.bak` 并保留全部 `env` 字段），绝不触碰 `~/.local-cli-bridge/` 余额与配置数据，并醒目提示在插件页刷新或重启 Antigravity 生效。

---

## 快速安装指南

### 前置条件
- 已安装官方 **Google Antigravity Desktop**（单文件工具箱现同时适配 `v2.40.0` / `v2.40.1` / `v2.41.1` / `v2.43.0`）；
- 已安装 **Node.js >= 18.18.0**（用于本地解包、注入并重打包你自己的 `app.asar`）。

### Windows 一键安装

**方式 A：单文件桌面 GUI 工具箱（推荐，无需 Node.js，仅 ~1.2 MB）**
1. 前往 [Releases](https://github.com/HHH-SABER/Antigravity-Chinese-Localization-Enhanced/releases) 下载 **`Antigravity-Toolbox-v2.43.3-win-x64.exe`**；
2. 双击直接运行，无需安装，界面内支持一键**全量汉化+增强**、**仅装增强插件**、**安装/还原 `AGENTS.md`**、**管理 `mcp-cli-relay` 插件（含前置体检与配置保护）**及**安全还原英文原版**。
> 本地自行从源码编译工具箱（需 Rust toolchain + Node.js）：运行 `npm run build:gui`。

**方式 B：开源脚本本地注入（需 Node.js >= 18.18.0）**
```bash
git clone https://github.com/HHH-SABER/Antigravity-Chinese-Localization-Enhanced.git
cd Antigravity-Chinese-Localization-Enhanced
```
然后直接双击运行根目录的 **`一键本地注入汉化与增强.bat`**，或在终端执行：
```bash
node localize.js --now
```
脚本会自动完成：**关闭 Antigravity 进程 → 备份官方原版 `app.asar.bak` → 本地解包 → 注入汉化 + 提示词增强 + 思考过程翻译 → 重新打包并部署**。

> 如果只希望在英文原版客户端上**单独安装提示词增强与思考过程翻译插件**（不汉化界面），可双击 **`一键仅安装提示词增强插件.bat`**，或执行 `npm run enhancer:now`。
>
> 也可运行 `打开汉化控制中心.bat` 启动本地 Web 控制面板（`http://127.0.0.1:3388`）。

### macOS / Linux 安装
```bash
git clone https://github.com/HHH-SABER/Antigravity-Chinese-Localization-Enhanced.git
cd Antigravity-Chinese-Localization-Enhanced
chmod +x 运行汉化.sh
./运行汉化.sh
# 或无头命令行直接部署：
node localize.js --now
```
> macOS 替换 `app.asar` 会使官方代码签名失效，请参考控制中心提示或使用 `node localize.js --launch-signed` 保留签名模式。

---

## 配置提示词增强与思考过程翻译

1. 启动 Antigravity 后，右键或 `Alt+点击` 输入框旁的 **✨** 按钮（或点击任意思考过程旁的 **译** 按钮）打开设置面板；
2. 选择模型服务商（推荐 DeepSeek / 智谱 `glm-4-flash` / Gemini / 本地 Ollama / 本地 `127.0.0.1` OpenAI 兼容服务）并填入 API Key（本地 Ollama 与 `127.0.0.1` / `localhost` 接口无需 Key）；
3. 个人配置仅保存在本机用户目录（Windows 为 `%APPDATA%\Antigravity\agy-prompt-enhancer.json`，权限 `0600`），不会写入代码仓库。

---

## 常用维护命令

```bash
# 查看当前客户端安装路径、版本与汉化状态
node localize.js --check-status

# 本地解包注入并立即部署
node localize.js --now

# 运行注入语法与插件单元测试
npm test

# 运行核心词典与 DOM 免疫测试
npm run test:i18n

# 安装 / 还原全局协作规则 (AGENTS.md)
npm run rules:install
npm run rules:restore
```

---

## 进阶生态推荐（姊妹插件）

如果你想在汉化之外进一步**大幅节省主模型额度**，推荐使用同一作者维护的独立姊妹项目 —— **[mcp-cli-relay (`v0.8.2`)](https://github.com/HHH-SABER/mcp-cli-relay)**（标准 Antigravity Plugin，独立仓库按需安装，不增加汉化主包体积与依赖）：

- **多模型低成本接力**：通过标准 MCP 串联本机 **豆包 / WorkBuddy / Qoder**，并支持一键自动扫描与可视化接入 **Claude Code、Codex CLI、Gemini CLI、OpenCode、Aider** 等任意编码 CLI，按“低成本扫库 → 主大脑窄视野规划 → 智能接力施工”大幅省额度；
- **原生交互式「多模型控制台」**：基于 Antigravity 原生 MCP App（侧边栏 + 左侧全局入口），可视化查看跨会话消耗战报、一键校准余量、调整接力链顺位与 CLI 健康体检（面板操作零主模型 Token 消耗）。

```bash
# 快速安装为 Antigravity 标准插件（独立仓）
git clone https://github.com/HHH-SABER/mcp-cli-relay.git
cd mcp-cli-relay
pip install -e .
# Windows: .\scripts\install-plugin.ps1   |   macOS/Linux: bash ./scripts/install-plugin.sh
```

---

## 致谢与协议

- 上游核心汉化引擎与词典来自 **[antigravity-cn-community/Antigravity-Chinese-Localization](https://github.com/antigravity-cn-community/Antigravity-Chinese-Localization)**，谨向原作者 `@aabbWei` 及社区贡献者致谢。
- 本项目遵循 **MIT License** 开源，详见 [LICENSE](LICENSE) 与 [NOTICE.md](NOTICE.md)。
