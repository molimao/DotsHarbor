# DotsHarbor

DotsHarbor began with a problem in ChatGPT Dots: following multiple long-running tasks in one conversation window is cumbersome. It explores a dedicated workspace for switching between task conversations, seeing unread replies and managing schedule requests.

源于 ChatGPT Dots 多任务会话不易追踪的体验：把独立任务聊天、未读消息和定时任务集中在一个工作台。当前公开版本仅使用虚构数据，不接入真实账号。

[Run local demo / 本地体验](#quick-start) · [简体中文](#中文快速开始) · [Ask your Dot / 交给 Dot](#ask-your-own-dot-to-set-it-up) · [v0.3.4 preview release](https://github.com/molimao/DotsHarbor/releases/tag/v0.3.4) · [Contribute / 参与贡献](#contributing)

[Deployment and integration](docs/deployment.md) · [部署与集成指南](docs/deployment.zh-CN.md)

**Current release: 0.3.4 · MIT · Synthetic local preview.** DotsHarbor is an independent prototype, not an official OpenAI product or a hosted service. It does not connect to your real Dot or ChatGPT account. The local demo needs no API key or account login.

![DotsHarbor English interface: fictional release readiness task, chat and task details](docs/images/dotsharbor-en.png)

*Actual DotsHarbor 0.3.2 UI, captured in Chromium with a fictional project, seeded example messages and explicitly simulated task data. No real account or native task is connected.*

## What you can try today

- Separate chats, grouped work tasks and scheduled-task views.
- One-click ordinary reply options for explicit assistant prompts; earlier choices remain read-only. Choices are normal local messages, never native approvals.
- A message queue with simulated processing and terminal replies, automatic refresh, draft preservation, read/unread state, and reversible archive/remove.
- Browser-local conversation pinning, attachments and explicit workbench quotations; local usage counts, not official model tokens or quota.
- A local mock task handoff and simulated schedule edit. Neither opens nor changes a real native task or schedule.

Choose EN or 中文 in the sidebar to switch interface language. The preference persists in the browser; free-form task and chat text is preserved, and synthetic example messages may stay in their original language. Native Dot history, real dispatch, instant streaming, event webhooks and real schedule changes are **not enabled**.

### New in v0.3.4

The synthetic demo now prioritizes eligible messages across independent conversations, retains drafts and request keys when delivery cannot be confirmed, reconciles exact saved history without automatically resending, and protects lease-expiry and terminal-reply transitions. The interface avoids redundant transcript refreshes while preserving local demo boundaries. These changes do not enable real native dispatch or instant streaming.

## Quick start

Use Git, Bash, npm and **Node.js 24 recommended** (the package declares Node.js >=22.13). On Windows, use an environment with Bash, such as WSL.

```bash
git clone --branch v0.3.4 --depth 1 https://github.com/molimao/DotsHarbor.git
cd DotsHarbor
npm ci --ignore-scripts
npm run build
npm run validate
npm test
npm run dev -- --host 127.0.0.1 --port 4173
```

Open <http://127.0.0.1:4173> in a browser on the same machine. Stop with Ctrl+C. If the port is occupied, choose another unused loopback port.

**Local demo only.** The database is in memory and resets on restart; some browser-local preferences and drafts persist. Never enter real private information, bind the demo to a public address, or forward the port through a public tunnel.

### Ask your own Dot to set it up

Open your own Dot or coding assistant, paste the prompt below, and authorize access to a suitable workspace if needed. Sharing the GitHub link alone does not install or connect anything.

> Please inspect the public repository https://github.com/molimao/DotsHarbor. In a new local workspace, check Git, Bash, npm and Node.js (24 recommended), clone the v0.3.4 tag in a new checkout, inspect package.json and the security notes, then run npm ci --ignore-scripts, npm run build, npm run validate and npm test. If these succeed, launch the synthetic demo on 127.0.0.1:4173 and verify one simulated message from queue to terminal reply. Tell me the actual test result and how to open the local page on the selected machine. Do not expose the server publicly, import personal chats, use account credentials, or enable native integrations without my explicit approval. If the environment cannot complete a step, tell me exactly which step and why.

### Try the workflow

1. Choose **Tasks / 工作任务** → **Test task A**. Click the star to pin it and refresh; browser-local pin order is retained.
2. Send a fictional message with Enter (Shift+Enter inserts a newline). Watch the queued/processing state become a reply explicitly marked **Local simulation**.
3. Click **Demo task source / 模拟任务入口**. This opens a local placeholder. Return and switch to Test task B for fictional options. Click one option once to send a normal reply; the local demo queues and simulates it. An existing unrelated draft is kept.
4. Open **Schedules / 定时任务**, inspect a sample schedule and try a simulated edit. The adapter reports that no real schedule changed.
5. Try a draft, refresh, then return to the same chat. The draft remains until you send it. Usage displays local character counts, not model tokens.

Want to test it further, understand the architecture, or plan a real integration? Read the [deployment guide](docs/deployment.md), including screenshot/video capture instructions and safety requirements.

## 中文快速开始

![DotsHarbor 中文界面：虚构的版本发布清单、对话与工作现场](docs/images/dotsharbor-zh-CN.png)

*真实 DotsHarbor 0.3.2 界面截图：虚构项目、预置的示例对话和模拟任务数据。没有连接任何真实账号或原生任务。*

DotsHarbor 是独立的 AI 任务与会话工作台原型：集中管理会话、工作任务和定时任务请求，支持独立聊天、消息排队、置顶、草稿、附件、已读状态、归档恢复及本地用量统计。

在侧栏选择 EN 或中文即可切换界面语言，选择会保存在浏览器中；输入的任务、会话文本保持原文，虚构示例消息也可能保留原语言。

**一键选择体验：** 打开 Test task B，点击明确选项即发送一条普通模拟消息，旧选项只展示，不执行平台审批。其他草稿、附件及引用不会被覆盖。

**0.3.4 新增：** 优先处理各独立会话可领取的队列首条消息；回执缺失或错误时保留原请求键和草稿，仅凭精确历史核对恢复，不自动重发；加强租约过期与最终回复的状态保护，并减少不必要的聊天刷新。未启用真实原生派发或实时流式回复。

**0.3.4 是虚构数据演示版，不是官方 OpenAI 产品。** 每一条模拟回复都明确标注，模拟定时任务不会修改真实计划，暂未启用真实 Dot 原生派发、实时流式回复、事件 Webhook 或真实账户接入。

准备 Git、Bash、npm 和 Node.js（推荐 24，最低声明版本 22.13；Windows 可通过 WSL 使用 Bash），复制上方 Quick start 命令，在同一台机器的浏览器打开 <http://127.0.0.1:4173>。停止时按 Ctrl+C。

### 把项目交给自己的 Dot

在你的 Dot 或编码助手中粘贴这段话。如果它需要工作区权限，请按实际需求授权；仅发送仓库链接不会自动安装或连接账号。

> 请检查公开项目 [DotsHarbor](https://github.com/molimao/DotsHarbor)，在一个新的本地工作区执行。先检查 Git、Bash、npm 和 Node.js（推荐 24），克隆 v0.3.4 标签，阅读 package.json 和安全说明，依次执行 npm ci --ignore-scripts、npm run build、npm run validate、npm test。通过后在 127.0.0.1:4173 启动虚构数据演示，测试一条模拟消息从排队到最终回复，并把真实测试结果、开发服务地址和打开方式告诉我。不要公网暴露服务，不导入个人会话，不使用账号密钥，未经我明确批准不得启用原生集成。如果某一步无法完成，请说明具体原因。

### 体验顺序

1. 进入「工作任务」，选 Test task A，点击星标置顶，刷新确认。
2. 发送任意虚构消息，Enter 发送、Shift+Enter 换行，观察排队与最终模拟回复。
3. 点击「模拟任务入口」，返回后切到 Test task B，确认两个会话历史相互独立。
4. 进入「定时任务」，查看并编辑模拟计划；真实计划不会改变。
5. 输入草稿后刷新，确认草稿保留。

本地演示的数据库重启清空，部分浏览器设置及草稿可能保留。**不要填写真实隐私数据、公开监听地址或开启公网隧道。** 进一步自测、截图录屏和真实集成的前置要求见 [中文部署与集成指南](docs/deployment.zh-CN.md)。

## Contributing

Start with a small, reproducible improvement using fictional examples. Open an [issue](https://github.com/molimao/DotsHarbor/issues) for a specific usability problem or submit a [pull request](https://github.com/molimao/DotsHarbor/pulls) with a focused fix. Good first contributions include keyboard navigation, responsive layout, translation and local demo reliability. Run the build, validation and tests first; describe what you verified and what remains untested. See the [development workflow](docs/deployment.md#development-and-contributing) and [Security policy](SECURITY.md). Do not put private account data, credentials, task snapshots or actual conversation history in issues or screenshots.

欢迎提交可复现的界面问题或小型改进，例如键盘导航、移动端布局、翻译与本地演示可靠性。提交前运行构建、验证和测试，并说明实际验收结果。请勿在 Issue、截图或补丁中包含真实账号、密钥、任务快照和个人会话。

[Changelog](CHANGELOG.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
