# DotsHarbor: run, verify and integrate

[中文](deployment.zh-CN.md) · [README](../README.md)

## Supported setup: local preview

The 0.3.3 release is a local-only synthetic demo. It needs Git, Bash, npm and Node.js >=22.13 (Node 24 recommended). No API keys, model provider, account login, remote database or Playwright installation is required for the basic demo.

```bash
git clone --branch v0.3.3 --depth 1 https://github.com/molimao/DotsHarbor.git
cd DotsHarbor
node --version
npm ci --ignore-scripts
npm run build
npm run validate
npm test
npm run dev -- --host 127.0.0.1 --port 4173
```

The server reports `LOCAL TEST READY 4173`. Open <http://127.0.0.1:4173> on that computer. In another terminal you can check HTTP availability with `curl -fsS -o /dev/null http://127.0.0.1:4173`. Stop the server with Ctrl+C.

If working with an assistant in a remote workspace, loopback refers to the remote computer, not your laptop. Ask it to use a preview on the selected machine or an independently authenticated private preview supported by that environment. Do not open the demo to a public interface or public tunnel.

## Architecture

```text
Browser UI (assets/)
        | local HTTP
        v
Worker routes (worker/; generated index.js)
        | owner-scoped SQL
        v
SQLite-compatible data model (drizzle/)
        ^
        | queue admission / terminal reconciliation
Local simulated adapter (scripts/demo-adapter.mjs)
```

- `assets/`: browser interface, chat rendering, draft and pin state.
- `worker/`: snapshot, conversation, queue, schedule, attachment and local usage routes.
- `drizzle/`: SQLite/D1-compatible schema migrations.
- `scripts/assemble.mjs` and `scripts/build.sh`: generate the worker and build output. Generated `worker/index.js` and `dist/` are not tracked.
- `tests/local-ui-server.mjs`: loopback-only HTTP server, synthetic identity, temporary database.
- `scripts/demo-adapter.mjs`: simulates a queue consumer without external network calls or credentials. It never opens native tasks, transfers attachments to agents, or changes real schedules.

The local identity injection is for tests, not authentication. The worker must not be deployed as-is behind a public origin that permits caller-supplied identity headers. Local database rows reset on restart; browser-local preferences, pins and drafts may persist.

## Real integration: design requirements, not a supported deployment recipe

Select the sidebar language control to use EN or 中文. Your selection is browser-local; free-form messages are not translated.

The public repository does not provide a verified native Dot adapter, event subscription, API credentials or a production-ready hosting configuration. `hosting.example.json` is a placeholder, not permission or a complete configuration. A Dot cannot be guaranteed to connect the project merely by reading its link.

If you design your own integration, keep real access disabled until all these conditions are met:

1. Identify a documented, authorized task/history/schedule API that actually supports the intended account. Verify capability and terms instead of inventing native routes or scraping private sessions.
2. Use a private deployment with real login, verified server-side identity, per-owner authorization and protected secrets. A trusted authentication gateway must strip untrusted incoming identity headers before injecting independently verified identity. Require HTTPS and origin/CSRF controls; do not rely on a reverse proxy alone.
3. Use durable private databases/object storage, isolated per owner, encrypted credentials and attachments, backups, retention controls and audited access. Never seed the DB with another person's records.
4. Implement a provider-specific consumer with bounded leases, idempotency, actual admission and terminal receipts, retry/reconciliation, cancellation and explicit approval for consequential external actions. A webhook acknowledgment is not proof that a native task ran.
5. Validate isolation, secret handling, retries after lost responses, revocation and rollback in a disposable test environment with synthetic data. Verify the complete real authorized path separately before opening it to your own account.

Do not publish a real integration, expose any secret, or configure a public tunnel without separately reviewing that deployment and getting the owner's explicit approval. The local mock server is intentionally unsuitable for self-hosting as a public service.

## Development and contributing

```bash
npm ci --ignore-scripts
npm run build
npm run validate
npm test
```

For browser acceptance in a disposable development checkout, additionally install Playwright and Chromium:

```bash
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:browser
```

Browser checks are optional; Chromium support and OS dependencies must be present. Do not commit transient dependencies or browser binaries. Test a change through the actual control, API or queue boundary it affects. Keep mock vs native behavior explicit, use fictional examples only, and describe the observed result and unverified limitations in the pull request.

For manual queue debugging, stop the normal server and restart with:

```bash
npm run dev -- --manual --host 127.0.0.1 --port 4173
```

The simulated consumer is disabled in this mode. Messages can remain queued until a test client handles them. Restart without `--manual` for the automatic simulated reply.

## Screenshots and short demo videos

Record a fresh local demo using purely synthetic data. Avoid private tabs, browser account names, notifications and other sensitive information. For consistent screenshots use a desktop viewport around 1440×900 and a mobile viewport around 390×844. Show one task selected, a visible transcript, composer and task context. Capture the actual UI, not a fabricated mock.

The README includes these real Chromium captures of the same bilingual UI with fictional fixture data. Future assets should be captured and reviewed before linking:

- [Chinese interface screenshot](images/dotsharbor-zh-CN.png): actual local demo with fictional fixture data.
- [English interface screenshot](images/dotsharbor-en.png): actual English UI with fictional fixture data.
- `docs/images/dotsharbor-demo.mp4` (optional): actual screen recording, 20–30 seconds.

Demo sequence: choose Test task A, pin it, send a fictional message, wait for the Local simulation reply, then switch conversations and open the simulated schedule view. Make the Demo label visible and caption the video as a synthetic preview. No live provider is involved.

Review the image/video at full resolution before committing it. Add relative links to the README only once the files exist and match the released behavior.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Node version too old or SQLite unavailable | Check `node --version`; switch to Node 24 and rerun the commands. |
| Build fails or worker is missing | Run `npm run build` from the repository root; it assembles ignored generated files. |
| Port is occupied | Choose a free loopback port, e.g. `npm run dev -- --host 127.0.0.1 --port 4174`. Open that port. |
| Can't reach loopback from another computer | Use the browser on the same machine; do not make the demo public to solve it. |
| Browser suite cannot start | Install Playwright/Chromium and the dependencies required by your operating system, or report the browser checks as unrun. |
| Message never leaves queued | Check whether the server was started with `--manual` and restart without it. Do not assume a simulated receipt means an actual native execution. |
| User data disappears after restart | This is expected in the in-memory demo. It is not a persistent production data store. |
| Real Dot tasks or real schedules are absent | Expected: this release has not enabled native integration. Do not insert credentials or attempt undocumented methods. |

For suspected vulnerabilities, follow the [security policy](../SECURITY.md); do not report private data in a public issue.
