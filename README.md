# Argus

A terminal coding agent with four tools, no runtime dependencies and a local
record of its work. Ask Argus to fix a bug, interrupt it, then check which
tests passed and whether their results still apply to your working tree.

[中文快速上手](#中文快速上手) · [Install the command](#install-as-argus) ·
[Multiple projects](#work-on-several-projects) · [Usage and costs](#review-later)

## Start here

Use Node.js 22.9 or later. These examples work in Bash and Zsh.
If you already have the checkout, skip the clone and open its directory.
No dependency install is needed.

```bash
git clone https://github.com/cwdghh/argus.git
cd argus
node --version
ARGUS_DIR="$PWD"
node src/main.mjs --version
(umask 077 && cp -n .env.example .env)
```

Set `OPENAI_API_KEY` in `.env` or your shell, then run `npm start -- doctor`.
The template uses [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
over OpenAI Responses. [Configuration](#configuration) covers compatible
servers, model changes and proxies. The doctor checks Node, configuration
and endpoint reachability without sending credentials. It cannot verify
your key or model. Sending a prompt can incur provider charges even in
read-only mode.

### Start from any folder

If [installed](#install-as-argus), set `export ARGUS_ENV_FILE="$ARGUS_DIR/.env"`
in your shell. Then run `argus doctor` and `argus --read-only --session invoice`
from your project. This keeps model configuration in one place.

In the same shell, change to a trusted project and run the following command.
In a new shell, set `ARGUS_DIR` to the absolute path of the Argus checkout first.

```bash
npm --prefix "$ARGUS_DIR" start -- --cwd "$PWD" --read-only --session invoice
```

`--prefix` selects the Argus installation and its configuration. `--cwd`
selects the folder the tools start in. This works even when your project
has no `package.json`. Type `/status` to check **Cwd** before sending a task.
Use a different session name for each project and task. A fresh prompt with
`--session` accepts the launch folder or a saved subdirectory of it.
It checks this before sending anything. From a parent folder the saved
subdirectory remains active. To work elsewhere, pass `--cwd` with that
project's path.
`--open <name>` and `--continue --session <name>` explicitly return to a
saved folder. Inspect `argus --sessions` first. To install the
shorter `argus` command, see [Install as argus](#install-as-argus).

### 中文快速上手

1. 按[启动说明](#start-here)进入 Argus 仓库，在 `.env` 中配置模型和密钥，执行 `ARGUS_DIR="$PWD"`。
2. 在同一个终端进入目标项目，运行[上面的只读命令](#start-from-any-folder)。先用 `/status` 确认工作目录，再输入「请读项目说明，指出入口文件和测试命令」。只读模式也会向模型服务商发送相关内容，可能产生费用。
3. 用 `/exit` 退出，去掉 `--read-only` 并保留会话名重新启动，即可接着修改代码。每个项目和任务使用独立的会话名，例如 `订单修复`。
4. 先单独输入 `/verify npm test`，再发送任务。请将 `npm test` 换成项目实际的测试命令。完成后用 `/review` 看验收结果、`/diff` 看改动、`/usage` 看用量。

**回滚对话**　空闲时连按两次 Esc，或输入 `/rewind`。用 ↑↓ 选中要重写的问题，
按 Enter 回到提问前，原问题会放回输入框，修改后再发送。按 Esc 取消。
回滚只影响当前会话，文件修改、命令执行结果和已产生的费用不会撤销。
运行中按 Esc 仍然是中断。用 `/trail` 查看原轮次和回滚标记。

**设置代理**　使用 Node 24.14 或更新的 24.x 版本时，在你选用的 `.env`
中加一行，重启 Argus 即可。端口请填本地代理的 HTTP 或混合端口。

```dotenv
ARGUS_PROXY=http://127.0.0.1:10808
```

执行 `argus doctor`，检查 `ARGUS_PROXY` 和 `Endpoint` 两行。
`localhost`、`127.x.x.x`、`[::1]` 默认直连。此设置不会给 Git 或其他终端程序设置代理。
详见[代理说明](#proxy)。

如果已经[安装命令](#install-as-argus)，在 Argus 仓库里执行一次
`export ARGUS_ENV_FILE="$PWD/.env"`。也可以把带绝对路径的设置写入自己的
shell 配置。此后在任意项目里运行 `argus doctor` 检查连接，再执行 `argus`。
多个项目共用启动时的 API 配置。使用 `npm --prefix` 时请传绝对路径。

```bash
npm --prefix "$ARGUS_DIR" start -- --open "前端=$HOME/projects/web app" --open "后端=$HOME/projects/api"
```

本地模型和网关请显式设置 `ARGUS_BASE_URL`。只设置 `OPENAI_BASE_URL` 不能切换 Argus 的请求地址。

用 `/usage` 查看请求命中率、输入 token 复用比例和估算费用。官方 Astra 默认启用[缓存优化](#prompt-caching)。

按 **Ctrl+T**，用 **↑ / ↓** 选中会话，回车切换。在选择器里按 `p` 只看当前项目的历史，按 `s` 跳到历史区，按 `a` 找到等待批准的任务，Esc 返回。
已打开的标签始终保留。`argus --sessions --cwd "$PWD"` 可在终端里查看本项目的会话和运行状态。
输入 `/resume` 可直接浏览历史。原会话的草稿、检查和后台任务都会保留。用 `/inspect 审阅` 在当前目录另开一个只读会话。参阅[模型配置](#configuration)。

## Interactive use

In the read-only session, try `Find the entry point and the test command.`
The model can list directories and read files under the starting folder.
To enable editing, type `/exit`, then reopen the same session from the
same project folder without `--read-only`.

```bash
npm --prefix "$ARGUS_DIR" start -- --cwd "$PWD" --session invoice
```

For a project with a discount bug and an `npm test` script, enter the first
two lines separately. Adapt the test command and task to your project.
Wait for the task to finish before running the review commands.

```text
/verify npm test
Fix percentage discounts. Keep my uncommitted edits and add a regression test.
/review
/diff
```

`/review` shows recorded file actions, tool errors and checks at handoff.
`/diff [path]` shows current Git changes, including your earlier edits and
untracked names. Neither command sends the result to the model.

| While working | What to use |
| --- | --- |
| Submit, add a line, complete a path | Enter, Shift+Enter or Alt+Enter where supported, Tab after `@` |
| Expand or fold successful tool results | Ctrl+O, even while typing or waiting for an answer |
| Read earlier output and return to live updates | PgUp or mouse wheel, then End |
| Redirect a running task | `/steer <text>` |
| Interrupt and inspect | Esc, then `/trail` and `/diff` |
| Rewind a conversation | Esc twice while idle or `/rewind`, ↑↓ select, Enter restore, Esc cancel |
| Resume unfinished work | `/continue` after inspecting effects. Use `/resolve retry` or `/resolve abandon` for an uncertain attempt |
| Inspect a past turn | `/review 2` for turn 2, `/review 2 now` to compare it with today's tree |
| Manage sessions and model | `/sessions`, `/resume [name]`, `/new [name]`, `/model [id]` |
| Inspect limits and usage | `/status` for context, `/usage` for the session, `/usage 2` for turn 2 |
| More commands and shortcuts | `/help`, `/keys`, `/exit` |

Without flags, Argus prefers an available session in this folder, then a recent
subfolder match. See [discovery](docs/sessions.md#session-discovery). Use `--new`
for a fresh TUI. Read-only starts fresh unless you name a session. See
[session recovery](docs/sessions.md) for interruption and storage details.
The examples below use `argus` after installation or `npm start -- …` from
the Argus checkout.

### Rewind a conversation

Press Esc twice while idle or type `/rewind`. The newest prompt is selected.
Use ↑↓ or Home and End to choose an earlier one. Esc cancels. Enter restores
the conversation **before** that prompt and puts its original text in the
editor. Review it before sending. If you had a draft, press ↑ on the first line to recall it. The picker
shows the original turn number from `/trail`. Repeat any checks you still want with `/verify`.

Only this tab's saved conversation changes. Files, commands, current directory,
model, permissions and charges stay as they are. Review `/diff` before asking
for changes again. For a running task use Esc to stop and wait for idle.
Resolve uncertain tool effects or pending steering before rewinding.

`/trail` marks removed turns as `rewound`. Original numbers remain available
to `/review N` and `/usage N`, and session costs include those requests.
Reopening restores the active history. A rewind is not a privacy eraser.
Use Argus 0.7.0 or later with rewound logs. Older readers ignore the marker.

### Work on several projects

Launch several projects from one trusted folder. Paths are relative to the
launch folder. With `npm --prefix` this is the Argus checkout, so use
absolute paths for the projects. Quote arguments containing spaces.

```bash
argus --open "前端=./web app" --open 后端=./api
```

`name=folder` creates or resumes a named tab. A bare name requires an existing
session. The first tab starts in front. Nothing is sent until you submit.
A new tab is saved when you submit a prompt or change its model. Opening
an empty tab or running `/status` alone does not create a saved session.
All tabs use the launch configuration. A project folder's `.env` is not
loaded by opening a tab. The same name cannot target two folders.

For a single project, start Argus with a name such as `argus --session 前端`.
During a request you can open a second tab without interrupting the first.

```text
/open 后端 ../backend
```

Send the next prompt in the new tab. Both turns can run at once. Each
conversation accepts one turn at a time.

Press **Ctrl+T** and choose with **↑/↓** and **Enter**. Open tabs appear
first. Other saved conversations follow, newest first. If none remain,
`/resume` keeps the current tab highlighted. Selecting a saved row reopens its
project in another tab. The original draft, pending checks and work stay
in place. Switching alone sends no prompt and answers no approval.
If two shortened names look alike, the picker shows the part where they
begin to differ. The selected name has up to two lines above its folder.

| In the picker | Action |
| --- | --- |
| `p` | Filter saved history to the current folder and descendants. Press again for all projects. Read-only history stays in its launch root. |
| `s` | Jump to saved conversations. `/sessions` or `/resume` without a name opens here directly. |
| Home / End, PgUp / PgDn | Move to the ends or through a long list |
| `a` | Go to a waiting approval first, then other updates. `!#2 Ctrl+T` in the header points to tab 2. |
| `1`–`9` | Focus that open tab. Press Ctrl+T twice for the next open tab. |
| `n` / Esc | Start fresh in this folder / return to the editor |

A rule with a turn number separates prompts. Use that number with
`/review` or `/usage`. On shorter screens or with tall drafts the editor
drops the lower line to leave room for the answer.

The filter leaves every live tab visible, including background approvals.
The header counts busy background tabs when space permits. The picker updates
other terminals' existing rows every two seconds. Close and reopen the picker
to discover newly created sessions.

`argus --sessions --cwd "$PWD"` lists saved work below the current folder.
Add `--json` for `name`, `cwd`, `mtime` and `state`. A `running` session has
an active local turn. Pressing Enter on a running history row keeps it
selected while you wait. Directly opening an occupied name stops before
loading it as a recovered turn. A `busy` session has another writer or a lock whose
owner cannot be confirmed. Wait or use a new tab. A `saved` session has no
known live writer. An interrupted task can still require recovery.
Names remain unique across the same Argus home. Use distinct names such as
`web-tests` and `api-tests` to work in two projects.

- `/open <name> [folder]` switches to an open tab, resumes a saved session or
  starts a new one. Paths are relative to the current tab, including spaces.
  A new conversation without a folder inherits the current working directory.
  A read-only launch stays in its original project.
- `/inspect 审阅` opens an independent read-only tab for the current folder.
  Add a folder to inspect another project from a writable tab. The tab
  exposes only `read` to the model, even after `/new` or `/resume`. This
  restriction belongs to the tab. Use Ctrl+T to switch to an open writable tab. When reopening a session later, use
  `/inspect` or launch with `--read-only` to keep that restriction.
- `argus --sessions` lists saved names and directories without loading a
  provider. Use `--cwd <dir>` to filter and `--json` for automation. Reopen
  two saved projects with `argus --open 前端 --open 后端`. This opens the
  first tab in front and starts no requests.
- `/tabs` opens the same picker. `/close` closes the current idle tab.
  `/exit` waits for you to settle other tabs and queued checks. Use
  `/verify clear` or `/check clear` to discard an unused check in its tab.
  `/new` and `/resume <name>` protect pending checks before replacing a tab.
  Drafts and the open tab list live in memory. Reopen saved work in the picker.
- `/new` and `/resume <name>` can replace the current conversation. Use a distinct name
  per task. If another terminal committed first, use `/resume <name>`.
  For a rejected request in the same folder, review the restored draft and
  queued checks before sending it. If the saved conversation is no longer
  available, `/new <unused-name>` can carry that unsent draft into a fresh
  conversation in the same folder.

When a switch and more typing arrive together, review the held draft
before sending it. A failed switch keeps the original tab selected and
shows the full error in its transcript. Use ↑ to recall the held text.
If the destination already has a draft or is waiting for approval, use ↑
after leaving that state.
Ctrl+C on an idle draft clears it and ↑ brings it back.

Concurrent turns share the launch provider and can incur concurrent charges.
Use separate checkouts for concurrent changes to the same project. Tabs
isolate conversation state, but share the filesystem and shell permissions.

### Terminal display

Session names can include Chinese characters, for example `argus --session 发票修复`.
The editor moves and deletes by visible character, including joined emoji.

Use `/view compact` to keep successful calls on one line. A ◐ marks a
paged or truncated result. Errors, approval requests and stale checks stay
visible. Use `/view full` for recorded previews and timings. Pressing Ctrl+O
switches between these views without changing the conversation.

If colors are hard to read, try `/theme dark`, `/theme light` or `/theme mono`.
`/theme auto` uses the detected palette. These commands affect the running
terminal. Set `ARGUS_THEME` and `ARGUS_VIEW` in [your environment](.env.example)
to keep a preference between launches.

## Headless

A named session carries pending `/steer` corrections into its next prompt,
including when switching from the terminal UI to headless mode. Use
`/steer list` and `/steer cancel <id>` before switching if a queued
instruction no longer applies.

A prompt runs one turn. Assistant text goes to stdout and diagnostics to
stderr. Use `--json` for one result and npm's silent flag to omit its banner.
Startup and persistence failures can leave stdout empty.

```bash
git diff | npm run --silent start -- --stdin --read-only "Review this patch"
npm run --silent start -- --session fix --verify "npm test" --json "Fix the failing test"
```

`--stdin` takes up to 256 KiB of piped UTF-8 as the prompt or appends it to
your prompt. Send only material you intend to share with the provider.

`--max-steps 12` overrides `ARGUS_MAX_STEPS` for this invocation. The last
step is reserved for a reply. Retries and tool batches mean this is not a
price limit. If a named run stops early, inspect the saved state first.

```bash
npm start -- --trail --session fix
npm start -- --review --session fix
# Continue unfinished work, including a final answer with unmet verification.
npm start -- --continue --session fix
```

### Check the result

`--check "npm test"` observes an exact shell command if it runs.
`--verify "npm test"` also requests it after editing and requires fresh
evidence. Repeat either flag for additional commands. In the TUI, register
`/check` or `/verify` before a prompt. Each supports `list` and `clear` and
applies to one turn. An explicit `/continue` or `--continue` in the same
directory inherits required commands from a recorded turn. Supply a new list
to replace them. Checks need fresh evidence every time. Use a new prompt
to start without requirements. After crash recovery, repeat the checks if
there was no final record. Saved reviews list earlier file actions in the
continuation chain separately. A skipped, altered or wrong-directory command cannot
satisfy a requirement. Later edits invalidate earlier checks.

Freshness requires a bounded Git worktree snapshot. If a successful command
shows `unknown`, inspect the reported cause before paying for another turn.
For example, an ordinary folder without Git has no worktree to compare.
A later shell command can invalidate a check even when it only reads status.

### Review later

The footer's arrows show the latest reported request input and output.
`/status` shows the exact input count separately from the sum of reported
requests. A confirmed Astra Standard price also shows the short or long rate
for that request. The long rate starts above 272,000 input tokens.
Cache reads (`≡`) and writes (`✚`) are input details. Reasoning tokens (`✶`) are included in
output. For partial usage, the report shows how many recorded requests have
reconciled counts. Missing turns and damaged logs are flagged separately.

Use `argus --usage --session invoice` or add `--turn 2 --json` for a local
breakdown without prompts, commands or answers. `/usage 2` and `--turn 2`
also show each attempt in order, including retries, the pricing tier or the
reason no price is available. Cache hits count requests reporting at least
one read token. The input share divides total read tokens by total input.
Both include retries. Missing read counts or incomplete request totals
suppress the percentages. Partial details cover only reported counts.

The USD estimate uses [Astra Standard prices](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
and [30-minute cache writes](https://developers.openai.com/api/docs/guides/prompt-caching)
as of December 2026. Each eligible request is priced separately. Cache savings
compare the same input at ordinary rates, including the extra cost of writes.
Partial amounts include only priced attempts. This estimate excludes account
discounts, taxes and unreported usage.
New records require an exact match between the requested and returned
Astra model, a confirmed Standard tier and reconciled input, output, total,
cache read and write counts. Older sessions and other endpoints may show tokens
without a price. The provider bill remains authoritative.

`--trail` lists numbered turns, continuations, outcomes and reported usage.
`--review` reads the latest turn or one selected by `--turn N`. Both work
without a key and accept `--json`. To see if the same code is still present,
add `--current` and point at the worktree you want to compare.

```bash
npm run --silent start -- --session invoice --trail
npm run --silent start -- --session invoice --review --turn 2 --current --cwd ../my-project --json
```

For example, after editing a tested file, the original `verification` can
remain `passed` while `current.verification` reads `stale`. Argus never
replays saved commands to make this comparison. Ignored files and external
dependencies are outside the [Git snapshot](docs/architecture.md#verification-evidence).

| Invocation | Exit 0 | Exit 2 |
| --- | --- | --- |
| Run a task | Completed, all required checks satisfied | Completed, required verification unmet |
| Read a trail or review | Read succeeded | — |
| Review with `--current` | Completed, required checks passed and the measured tree matches | Changed, unknown or unverified |

Errors and local limits exit 1. Ctrl-C exits 130 and SIGTERM exits 143 in headless mode.

## Configuration

To use a single trusted file, set `ARGUS_ENV_FILE` **in the shell** before
starting Argus. With this option the shell still wins, both implicit files
are skipped, and an unreadable selected file stops startup.

```bash
export ARGUS_ENV_FILE="$HOME/projects/argus/.env"  # replace with your absolute path
argus doctor
```

Run `doctor` alone. Its unauthenticated HEAD probe checks reachability.
Additional run flags are rejected locally. Use `argus -- doctor` only if you
want to send that word to the model.

By default settings load from the shell, the launch folder's `.env`, then
`~/.argus/.env` in descending priority. See [.env.example](.env.example)
for defaults and compatible Chat Completions servers. `--cwd` selects the
initial tool directory. Argus rejects an explicit target unrelated to the
saved working directory. It does not load the target's `.env`
or relocate a relative `ARGUS_HOME`. A generic key from the home file
cannot fill a different launch endpoint. Only launch from trusted projects.

Restart after changing configuration. Saved sessions keep their model.
Override it with `--model <id>` or `/model <id>`. Endpoint and protocol
remain separately configured. Responses uses `store: false` and local history.

Pick one block in [.env.example](.env.example). The API style selects a
wire format. All four settings use streaming and the same local tools.
Chat gateways must mark tool replies with `finish_reason: tool_calls` and
supply a distinct ID per call. A text-only stop cannot authorize a tool.

| `ARGUS_API_STYLE` | Route appended to `ARGUS_BASE_URL` | Use when |
| --- | --- | --- |
| `responses` | `/responses` | OpenAI Responses with stateless tool replay |
| `chat` | `/chat/completions` | Chat Completions with usage reporting |
| `chat-minimal` | `/chat/completions` | A gateway rejects optional tool-choice or usage flags. Counts may be missing |
| `messages` | `/messages` | Experimental Anthropic Messages with text and client tools |

Use `ARGUS_BASE_URL` for the destination. If only `OPENAI_BASE_URL` is set
and differs from the default destination, Argus stops before connecting.
A matching full route also works. A mismatched route or unknown style fails
before the first model request. No redirects or provider switching. When
changing providers, use a fresh session to avoid sending prior history.
A saved model overrides the configuration until changed explicitly.

For OpenAI, edit the following values in the launch folder's `.env`.

```dotenv
OPENAI_API_KEY=sk-your-key-here
ARGUS_BASE_URL=https://api.openai.com/v1
ARGUS_MODEL=gpt-6.3-astra
ARGUS_API_STYLE=responses
ARGUS_REASONING_EFFORT=xhigh
```

Use `ANTHROPIC_API_KEY` only for the official Anthropic endpoint. Set
`ARGUS_MODEL` explicitly. Messages uses `ARGUS_MAX_OUTPUT_TOKENS` (default
8192). Its [tested scope](docs/architecture.md#stream-completion) covers
scripted streams. Extended thinking and server tools are outside this scope.

Use a dedicated `ARGUS_API_KEY` for a trusted gateway. It overrides provider
keys and can go to any configured endpoint. Avoid exporting it globally.
Remove incompatible reasoning and cache settings when changing providers.
Run `argus doctor` to confirm the selected model, protocol and host before
sending project content. Never commit a populated `.env`.

### Prompt caching

Start with the defaults. Keep the same tools, system instructions and
model across related tasks. Put changing requirements in the prompt.
Open an existing session to continue a task with its original history.
Use `/usage` after several tool calls. Look at **cache savings** as well as
the two percentages. A large one-time write can cost more than it saves.

On the official GPT-6.3 Astra Responses endpoint, the minimum eligible
prefix is 1,024 tokens. Argus adds no padding. The default 30-minute
writes cost 1.25 times regular input, and reads cost 0.05 times regular
input. Reuse depends on the provider, the exact prefix and its lifetime.
See [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).

| Optional `.env` setting | When to use it |
| --- | --- |
| `ARGUS_ASTRA_CACHE=auto` | Default. Share stable instructions and keep caching through the latest eligible message. On the final allowed step of an unnamed headless command, leave the newest suffix out of the write. |
| `ARGUS_ASTRA_CACHE=implicit` | Use provider defaults without additional cache fields, for comparison or compatibility. |
| `ARGUS_ASTRA_CACHE=off` | Disable reads and writes for a one-off input you will never reuse. This also disables reuse within the tool loop. |
| `ARGUS_CONTEXT_CACHE=on` | Separate opt-in for Chat and [Messages](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) endpoints that accept ephemeral `cache_control` blocks. Leave unset on other gateways. |

The Astra option only affects the exact official model and endpoint. No
cache setting changes local session storage. The [design notes](docs/architecture.md#prompt-caching)
explain the request layout, measurements and limits.

### Proxy

For a single Argus-specific setting, use a Node build with
[http.setGlobalProxyFromEnv](https://nodejs.org/docs/latest-v24.x/api/http.html#httpsetglobalproxyfromenvproxyenv)
(Node 24.14+ on the 24.x line). Add the following to your chosen `.env`.
Use your HTTP or mixed proxy port. A SOCKS-only URL is unsupported.

```dotenv
ARGUS_PROXY=http://127.0.0.1:10808
```

Restart Argus and run `argus doctor`. The proxy line shows the selected
origin. The endpoint line reports reachability, which does not validate
credentials or prove the route taken. The setting covers HTTP(S) model
requests, evaluation clients and doctor. `localhost`, IPv4 loopback addresses, `[::1]`
and hosts in `NO_PROXY` are direct. Git and shell tools keep their own proxy configuration.
Use `ARGUS_PROXY=off` for direct connections or leave it unset for Node defaults.

On a runtime without dynamic proxy support, leave `ARGUS_PROXY` unset.
If the runtime supports Node's startup proxy option, configure it in the
shell before launch. Otherwise upgrade Node.

```bash
export NODE_USE_ENV_PROXY=1
export HTTPS_PROXY=http://127.0.0.1:10808
export HTTP_PROXY="$HTTPS_PROXY"
export NO_PROXY=localhost,127.0.0.1
argus doctor
```

### Context budget

The default is **400,000 tokens**. The meter shows the latest reported input.
Before the next turn, argus adds that request’s output once and summarizes
older history if the threshold is reached. The newest turns stay intact.
An active turn can grow further. This setting does not increase the model’s
window or cap spending. The character fallback and serialized request guard
count characters, which vary widely per token across languages.

If set, `ARGUS_MAX_REQUEST_CHARS` must be an integer of at least 500.
Invalid values stop live runs before the first request. Offline review
continues to work. Unset this variable to inherit the character budget.

The summary is used only when it shrinks the serialized request and fits
the safety limit. A local stop before sending costs zero tokens. A provider
can also reject an oversized first request. If the provider explicitly
reports a context length error before producing output, argus counts the
attempt and preserves the previous conversation. In either case, press ↑
to edit the rejected prompt. It stays out of later requests. Pending
corrections and the original continuation decision survive a rejected retry.

Set `ARGUS_COMPACT_TOKENS` for a smaller model or to compact earlier.
[Astra pricing](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
changes above 272,000 input tokens **per request**, before this default kicks in.
See [.env.example](.env.example) for retention and request limits.

## Safety and limits

Use trusted repositories and providers. Read-only restricts model tools for
this invocation. Configuration, session writes, provider requests and history
on explicit resume still apply. Files can contain secrets.

Normal mode asks for approval on recognized credential access, deletion,
permission changes and publication commands. Inspect the target and reason,
then press Y to approve once, N or Esc to deny. Headless blocks those calls.
Scripts and indirect access can bypass these [checks](docs/tools.md#local-approval).
Use isolation for untrusted code. See [known limits](GAPS.md).

## Install as `argus`

For a command that tracks this checkout, run `command -v argus` first.
If it prints an existing command, check what it runs before replacing it.
Otherwise, run the following from the Argus checkout.

```bash
npm link --offline --ignore-scripts
argus --version
```

The link follows your checkout, including branch switches. The command
loads the launch folder's `.env`. From another folder, configure your shell
or the home file once. Keep keys out of the projects you work on.

```bash
home_dir="${ARGUS_HOME:-$HOME/.argus}"
(umask 077 && mkdir -p "$home_dir" && cp -n .env.example "$home_dir/.env")
```

Edit `$home_dir/.env` if needed. Change to the target project before launching Argus.

```bash
argus doctor
argus --read-only --session invoice
```

After `/exit`, use `argus --session invoice` to continue with editing enabled.
If the command is missing, check that `$(npm prefix -g)/bin` is on your
`PATH`. To keep using only the checkout's provider settings, use
[the no-install command](#start-from-any-folder).

For a fixed version independent of the checkout, use a fresh output
directory so an older archive cannot match the install command.

```bash
out=$(mktemp -d)
npm run bundle -- "$out"
npm install --global --offline --ignore-scripts "$out"/argus-minimal-agent-*.tgz
argus --version
```

The npm package is marked private. The bundle command tests a temporary
installation and writes a SHA-256 checksum beside the archive. It never publishes.

## Develop

<!--
Kind: software
Created: 2026-12-05
-->

```bash
npm run verify        # repository checks and offline tests
npm run eval:tools    # live tool choice
npm run eval:coding   # live coding trials
npm run eval:context  # live compacted vs full context
```

Live evaluations can incur charges. Offline tests use scripted providers
and disposable state. Start with [AGENTS.md](AGENTS.md), the
[module map](docs/architecture.md#module-map) and [status](STATUS.md).

## Acknowledgements

Argus grew from studying [pi](https://github.com/earendil-works/pi) as a
conceptual reference. Its own [tool contract](docs/tool-surface.md) keeps
the model interface to `read`, `write`, `edit` and `bash`.

## License

The Argus source code and documentation are licensed under the
[Apache License 2.0](LICENSE). The personal Alipay image
(`docs/assets/alipay-qr.jpg`) is excluded. If you fork Argus, remove the
sponsorship section and image or replace them with your own.

## Support Argus

If Argus has saved you time, you can support its development via Alipay.

如果 Argus 帮你省了时间，欢迎用支付宝请我喝杯咖啡。赞助完全自愿，所有功能照常可用。

<img src="docs/assets/alipay-qr.jpg" alt="支付宝收款码 · Support Argus via Alipay" width="224">
