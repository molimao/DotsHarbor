# DotsHarbor
An independent workbench prototype for organizing AI-agent conversations and task progress. This repository contains a **synthetic local demo** and an experimental integration surface, not a public service or an official OpenAI product.

## What works
- Project and task navigation; separate conversation histories, message queue, and task context.
- Drafts, attachments, read/unread state, responsive layout, and reversible conversation archive/remove.
- Explicit workbench message quotation (not a native threaded reply), and local usage aggregates with Unicode character counts, task counts and verified latency. Official Dot tokens and quota are not available; no model token estimate.
- Owner-scoped worker routes, a SQLite/D1-compatible data model, revision-aware synchronization, and automation metadata.
- Native task dispatch and event delivery require explicit, documented platform support and authorization. Webhook delivery is not enabled by this repository; the local demo does not connect to or control any real ChatGPT account.

## Local demo (Node.js 22.13+, Bash)
```sh
npm run build
npm run validate
npm test
npm run dev -- --host 127.0.0.1 --port 4173
```

Open http://127.0.0.1:4173. The demo uses an in-memory database with fictional fixtures and simulated authentication. **Do not expose this demo to the internet.** Do not set its host to a public interface. All demo state is disposable. The included worker relies on verified owner identity headers from a trusted hosting environment; never trust caller-supplied identity headers in a self-hosted deployment. Configure your own hosting project, verified authentication, private storage, authorization, and supported native APIs before a real deployment. No live account, keys, task IDs or private instance data is included.

## Development and limitations
This early preview is not production-ready for arbitrary self-hosting. The worker source is assembled from individual modules; generated outputs and local state are excluded from version control. The tests exercise the local API and queue with synthetic data. Optional browser tests require a separately installed Playwright and Chromium. See source for interface boundaries. Never publish your own task snapshot, uploaded files, or identity credentials.

## 中文
DotsHarbor 是独立的 AI 任务和会话工作台原型，支持分类任务、独立对话、消息队列、附件、已读状态与任务背景。此公开版本使用虚构数据，不连接任何真实账户。按上方命令启动本地演示；真实原生任务交互需具体平台接口、授权及安全部署，不代表官方能力已开放。

Project and service names are used for interoperability descriptions, not to imply affiliation.

## Version 0.3.1: try the workflow
1. Open **工作任务** (Work tasks), choose **Test task A**, and click the star to pin it. Pins are browser-local and keep their priority after refresh. The list marks pinned items.
2. Enter a synthetic message and press Enter (Shift+Enter inserts a newline). The local demo adapter admits the message, displays queued/processing state, and reconciles a simulated terminal reply automatically in a few seconds. The message is not replayed when the page reloads. Every generated reply is explicitly labelled **Local simulation**.
3. Click **模拟任务入口** (Mock task handoff). This opens a local placeholder, not a real account or installed native client. Return to the workbench and switch to another conversation: its history remains separate.
4. The main refresh preserves the selected conversation and unsent draft, refreshes the active message history, and retains the last successful snapshot if one data source cannot be read. Queue polling remains adaptive. Choose **定时任务** (Scheduled tasks) to inspect the clearly labelled mock schedule: simulated saving, pausing or enabling only queues a local demo request, and the mock adapter reports that no real schedule changed. Placeholder schedule links are non-clickable in the local demo. Real native history and scheduling require an authorized integration.

### Test it
```sh
npm ci --ignore-scripts
npm run build
npm run validate
npm test
# Optional true browser checks: install Playwright and Chromium in a separate development environment,
# then run the browser suite. No browser dependency is needed to run the demo.
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:browser
```
The automated HTTP acceptance test starts the same loopback demo server used in the quickstart and checks mock admission/terminal lifecycle, duplicate suppression, task isolation, local handoff, and cross-origin/Host rejection. Browser tests additionally exercise actual controls. For queue debugging, `npm run dev -- --manual` turns off the local simulated adapter; the example queue stays pending until a test client moves it.

### Integration boundary and security
The local adapter is an injected mock of the queue interface in `scripts/demo-adapter.mjs`. It has no provider endpoint, account, credentials, or network behavior. No files are delivered to agents; file-bearing messages get an explicit simulation notice. A production integration would need independent authentication, verified admission and terminal receipts, idempotency, encrypted private persistence, and user-approved external actions. Do not infer that a URL, protocol, or tool schema in this example proves the availability of a platform API. In particular, this does not enable real native task dispatch, instant streaming, or event webhooks. All local SQLite state resets on server restart; only browser-local UI preferences/drafts may persist. Do not enter real private data.
