# DotsHarbor 部署、验收与集成指南

[English](deployment.md) · [README](../README.md)

## 当前支持：本地演示

0.3.4 是仅限本地的虚构数据演示版。需要 Git、Bash、npm 和 Node.js >=22.13（推荐 Node 24）。Windows 可通过 WSL 使用 Bash。基础演示不需要模型 API、任何账号登录、数据库服务或 Playwright。

```bash
git clone --branch v0.3.4 --depth 1 https://github.com/molimao/DotsHarbor.git
cd DotsHarbor
node --version
npm ci --ignore-scripts
npm run build
npm run validate
npm test
npm run dev -- --host 127.0.0.1 --port 4173
```

服务启动后会打印 `LOCAL TEST READY 4173`。在同一台机器打开 <http://127.0.0.1:4173>；如需检查 HTTP，可另开终端执行 `curl -fsS -o /dev/null http://127.0.0.1:4173`。按 Ctrl+C 停止服务。

如果助手在远程工作区执行，127.0.0.1 指的是远程机器，而不是你的电脑。优先使用该机器上的浏览器或执行环境提供的、独立鉴权的私有预览。**不要通过公网监听或公开隧道暴露本地演示。**

## 架构

```text
浏览器界面（assets/）
        | 本地 HTTP
        v
Worker 路由（worker/；构建生成 index.js）
        | 按用户隔离 SQL
        v
SQLite/D1 兼容数据模型（drizzle/）
        ^
        | 消息入队 / 最终结果核对
本地模拟处理器（scripts/demo-adapter.mjs）
```

- `assets/`：浏览器布局、聊天渲染、草稿与置顶状态。
- `worker/`：快照、会话、队列、定时任务、附件和本地用量路由。
- `drizzle/`：SQLite/D1 兼容数据库迁移。
- `scripts/assemble.mjs`、`scripts/build.sh`：生成 Worker 和构建产物，生成的 `worker/index.js` 与 `dist/` 不提交到 Git。
- `tests/local-ui-server.mjs`：只允许回环地址的 HTTP 演示服务，注入虚构身份，使用内存数据库。
- `scripts/demo-adapter.mjs`：模拟消息消费，不联网、不读取密钥、不打开原生任务、不向真实 Agent 发送附件，也不会更改真实定时任务。

演示身份不是真实认证。数据库重启清空，部分浏览器设置、置顶和草稿可能保留。

## 真实集成的前置要求（不是现成生产部署指令）

本仓库尚未开放或验证原生 Dot 适配器、真实事件订阅、账户凭据或生产部署配置。`hosting.example.json` 是示例占位文件，不是完整方案。给自己的 Dot 一条仓库链接也不能保证自动接入账号。

如需自行开发真实集成，保持真实访问禁用，直到满足：

1. 确认目标账户具备实际、明确文档和授权的任务、历史、定时任务接口。不要凭示例接口推断官方能力，不要抓取私有会话。
2. 私有部署必须有真实登录、可信服务端身份、逐用户鉴权和安全存储。认证网关必须先去掉调用方可伪造的身份头，再注入 经独立验证的真实身份。配置 HTTPS、来源和 CSRF 校验，不能只靠反向代理。
3. 使用持久私有数据库、私有对象存储及按用户隔离权限；密钥和附件加密，设置备份、保留期限和审计。不要导入任何未经授权的记录。
4. 在真实 Provider 消费器中实现有限租约、幂等、实际接收与完成回执、重试核对、取消和重要外部操作审批。Webhook 收件不等于 native 任务已执行。
5. 先用虚构数据验证权限隔离、凭据保护、回执丢失后重试、撤销以及回滚。只有实际原生接口端到端验收通过，才考虑单独审批连接自己的账号。

未经独立安全审核和所有者明确批准，不要发布真实集成、公开密钥或创建公网隧道。现有本地演示服务不适合直接作为公网生产服务。

## 开发与贡献

```bash
npm ci --ignore-scripts
npm run build
npm run validate
npm test
```

若需执行真实浏览器交互测试，在独立开发工作区安装 Playwright 和 Chromium：

```bash
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:browser
```

浏览器测试为可选项，需支持的 Chromium 环境及系统依赖。不要提交临时依赖、浏览器二进制文件或真实用户数据。通过用户实际入口验证改动，在 PR 中区分真实测试结果和未验证范围。

若手动调试消息队列：

```bash
npm run dev -- --manual --host 127.0.0.1 --port 4173
```

该模式停用模拟自动消费，消息可能停留在排队状态，直到测试客户端处理。恢复自动模拟回复时，去掉 `--manual` 重启。

## 截图与短视频

从真实本地演示截取，不使用伪造产品图，不出现浏览器私人标签页、账号名、通知或敏感信息。建议桌面尺寸 1440×900、移动端 390×844，清晰展示任务列表、聊天记录、输入框和任务信息。

当前 README 已包含从真实 Chromium 界面捕获的双语虚构数据截图；未来新增素材仍须实际拍摄并复核：

- [中文截图](images/dotsharbor-zh-CN.png)：真实中文界面，虚构数据。
- [英文截图](images/dotsharbor-en.png)：实际英文界面，虚构数据。
- `docs/images/dotsharbor-demo.mp4`（可选）：20–30 秒的真实录屏。

录屏内容：选择 Test task A，点击置顶，输入虚构消息，等待「Local simulation」回复，再切换任务和打开模拟定时任务视图。保留 Demo 标记，明确不是连接真实账户的演示。检查原始分辨率并确认无隐私信息，再提交素材。

## 常见问题

| 现象 | 处理 |
| --- | --- |
| Node 版本旧或 SQLite 不可用 | 检查 `node --version`，切换 Node 24 后重试。 |
| 构建失败或 Worker 不存在 | 在仓库根目录执行 `npm run build`，生成的文件默认不入 Git。 |
| 端口占用 | 改为新的回环端口，如 `npm run dev -- --host 127.0.0.1 --port 4174`。 |
| 其他机器打不开本地地址 | 在运行服务的同一台机器浏览；不要因此打开公网访问。 |
| 浏览器验收无法启动 | 安装 Playwright、Chromium 及对应操作系统依赖；无法执行就标明未跑。 |
| 消息一直排队 | 检查是否加了 `--manual`，去掉后重启；模拟回执不是原生执行证明。 |
| 重启之后演示数据消失 | 正常，演示使用内存数据库，非持久生产存储。 |
| 看不到真实 Dot 任务或定时任务 | 当前未启用真实原生集成，不要填写密钥或尝试无文档接口。 |

发现安全问题请按 [Security policy](../SECURITY.md) 私下联系维护者，不要在公开 Issue 附上私有会话或凭据。
