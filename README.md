# argus

Kind: software
Created: 2026-12-05

**A minimal terminal coding agent.** Four tools, zero runtime dependencies, no
build step — a streaming model loop you can read end to end.

```bash
cp -n .env.example .env     # set OPENAI_API_KEY in .env or your shell
npm start
```

The template uses [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
through the OpenAI Responses API. Argus also supports OpenAI-compatible Chat
Completions servers, including local ones. See [.env.example](.env.example)
for the settings. Shell variables take precedence over the project `.env`,
then `~/.argus/.env`, then built-in defaults.

## What makes it different

- **Small by contract.** `read`, `write`, `edit`, `bash` — a deliberately tiny
  tool surface, argued in [docs/tool-surface.md](docs/tool-surface.md).
- **Nothing hidden.** Plain ES modules on Node built-ins; no dependencies, no
  build, no framework.
- **Survives interruption.** Runs are checkpointed and crash-recoverable; a
  restart shows the saved prefix and `/continue` resumes from recorded progress.
- **One agent, two frontends.** The terminal UI and headless mode share the
  same loop, tools, and saved transcript.

## Interactive use

From this checkout, point Argus at a project without copying your credentials.
Replace `../my-project` with the project directory.

```bash
npm start -- --cwd ../my-project --read-only --session investigate
# After inspecting the project, exit and reopen with editing enabled.
npm start -- --cwd ../my-project --session investigate
```

Use a unique session name per project. `--cwd` sets the initial tool directory
even on a named resume. Configuration and relative `ARGUS_HOME` still come
from the launch folder. The target's `.env` does not configure Argus.
Read-only starts fresh unless you name a session. The model can list folders
and read files under the starting directory. It cannot run commands or edit.

For a fix, enter `/verify npm test` on its own line, then describe the bug.
After the turn, compare `/review` with `/diff`. The first reports recorded
actions and checks. The second shows current Git changes, including your own.

Streaming text and reasoning, Markdown tables, a scrollable transcript, a
multiline editor, and a footer showing cwd, model, git state, timing, and token
usage. `@path` mentions point the model at files:

```text
Review @src/agent.mjs and explain its failure modes.
```

- Enter submits, Shift+Enter adds a line; bracketed paste keeps its content.
- Esc interrupts a turn; Ctrl-C interrupts, presses again to force quit, and
  exits when idle. SIGTERM saves within a bounded window and exits 143.
- Up/Down browse history and suggestions; Tab accepts `@path` and command
  completions; PgUp/PgDn or the wheel scrolls.
- `/help` and `/keys` are the complete reference.

| Command | Action |
| --- | --- |
| `/status` | Session, model, cwd, usage, limits |
| `/model [name]` | Inspect or switch the session model |
| `/sessions`, `/resume <name>` | List or switch saved sessions |
| `/new [name]`, `/name <name>`, `/delete <name>` | Start, rename, delete |
| `/continue`, `/resolve retry\|abandon` | Resume an unfinished run |
| `/steer <text>`, `/check <command>` | Queue a correction / mark a check |
| `/verify <command>`, `/review` | Request verification on the next turn / inspect the last turn |
| `/diff [path]` | Local staged and unstaged preview under the current folder, plus untracked names |
| `/show <n>`, `/exit` | Replay a transcript block, quit |

Starting without flags resumes the session associated with the current folder.
Session records, crash recovery, and `/continue` semantics are specified in
[docs/sessions.md](docs/sessions.md).

## Headless

```bash
npm start -- --read-only "Trace the entry point and cite the files involved"
git diff | npm run --silent start -- --stdin --read-only "Review this patch"
npm start -- "fix the issue" --verify "npm test" --session my-task
npm start -- --review --session my-task
npm run --silent start -- --review --session my-task --json
npm start -- --continue --session my-task
```

Assistant text goes to stdout. Reasoning, tool calls and errors go to stderr.
Commands needing approval are blocked. Use `--json` for one result on stdout
instead of streamed text. Use `npm run --silent start` or the linked CLI to
avoid npm's banner. Startup and persistence errors can leave stdout empty.
With `--stdin`, up to 256 KiB of piped UTF-8 becomes the prompt or follows
the positional prompt. Use only input you intend to send to the provider.
The interactive `/diff` stays local.

### Bound a task

`--max-steps 12` overrides `ARGUS_MAX_STEPS` for this invocation. The final
model step is reserved for a reply. A step can include multiple tools or
request retries, so this limit cannot enforce a price or token budget.
Use a named session to keep work if time runs out.

```bash
npm start -- --session fix --max-steps 12 --verify "npm test" "Fix the failing test"
# Only if stopped early, inspect the saved turn first.
npm start -- --session fix --review
npm start -- --session fix --continue --verify "npm test"
```

In the TUI, `/status` distinguishes the last turn's total reported tokens
across requests from the active context size. Partial accounting is labeled.
Use `/review` for tool counts, errors and verification at handoff.

### Check the result

- `--check "npm test"` observes the command if it runs. `--verify "npm test"`
  also asks the model to run it after editing and requires fresh evidence.
  Repeat either flag for more commands. In the TUI, use `/check` or `/verify`
  before the prompt. Each has `list` and `clear` and applies to one turn.
- Use an exact command from the turn's starting folder in a Git worktree.
  The model still goes through the usual tool policy. If it skips a required
  command, changes it, runs it elsewhere, or edits afterward, verification
  is unmet. Non-Git and incomplete fingerprints cannot certify freshness.
- Exit 0 means a completed run with any required checks satisfied. Exit 2
  means a completed run with unmet verification. Failure or a local limit
  exits 1, Ctrl-C exits 130 and SIGTERM exits 143.
- `--review --session NAME` reads the latest saved turn locally without an API
  key or provider call. It reports recorded file actions, check outcomes at
  handoff and usage. It does not recheck today's files. Its exit code describes
  reading the report. In JSON inspect `outcome` and `verification` separately.
  See [evidence scope](docs/architecture.md#verification-evidence).

## Configuration

To upgrade an existing OpenAI setup, set `ARGUS_MODEL=gpt-6.3-astra` and
`ARGUS_API_STYLE=responses` in your existing `.env`. Keep your key and a
[supported reasoning effort](https://developers.openai.com/api/docs/guides/reasoning#reasoning-effort).
Responses requests use `store: false` and replay tool history locally.

Restart Argus after editing `.env`. Resumed sessions keep their saved model.
Use `/model gpt-6.3-astra` in the TUI or `--model gpt-6.3-astra` at startup
to override the saved model while keeping history. The next named run records
its model for future resumes. The endpoint and protocol stay configured
separately. Use `npm start -- --new` to start a fresh session.

Behind an HTTP proxy (Node 24+): proxy settings are read once at process start,
and values in `.env` alone arrive too late. Export them before starting:

```bash
export NODE_USE_ENV_PROXY=1
export HTTPS_PROXY=http://127.0.0.1:8080   # your proxy address
export HTTP_PROXY=http://127.0.0.1:8080
export NO_PROXY=localhost,127.0.0.1        # keep local servers direct
npm start
```

## Safety and limits

Use trusted projects and providers. Read-only limits model tools for **this
invocation**. Local configuration, session writes, history sent on explicit
resume and ordinary model requests still apply. Files can contain secrets.
See [read boundaries](docs/tools.md#read) before sharing private material.

In normal mode, [approval checks](docs/tools.md#local-approval) cover common
credential files, deletion, permission changes and publication commands.
Read the target and reason before pressing Y. Use N or Esc to deny. Headless
runs block these recognized calls. Scripts and indirect access can bypass
these checks. Use an isolated environment for untrusted code.

The model proposes; local code validates, authorizes, and executes. Tool calls
run sequentially; reads are bounded and paged; file writes and edits are
atomic; long conversations compact deterministically; results and requests
have size caps; model calls have retry, timeout, and step bounds. Shell
approval is a best-effort accident backstop, not a sandbox. Exact behavior is
in [docs/tools.md](docs/tools.md); known limits are in [GAPS.md](GAPS.md).

## Install as `argus`

```bash
npm link
(umask 077 && mkdir -p ~/.argus && cp -n .env.example ~/.argus/.env)
# put the machine-wide key, endpoint, and model in ~/.argus/.env
argus doctor
argus --new
```

`npm link` points the global command at this checkout, so edits apply
immediately. `argus doctor` verifies configuration and endpoint reachability
without sending credentials; it cannot prove the key or model works. This
package is private and is not published to npm.

## Develop

```bash
npm run verify        # repository checks + offline tests
npm run eval:tools    # opt-in live tool-choice evaluation
npm run eval:coding   # opt-in coding-task trials (may incur API cost)
npm run eval:context  # opt-in compacted-vs-full context A/B (may incur API cost)
```

Offline tests use a scripted SSE server and a disposable home directory; live
evaluations need credentials and cost money. Architecture and workflow:
[AGENTS.md](AGENTS.md), [docs/self-updating.md](docs/self-updating.md),
[docs/architecture.md](docs/architecture.md). Current state:
[PROGRESS.md](PROGRESS.md), [GAPS.md](GAPS.md), [NEXT_STEPS.md](NEXT_STEPS.md).

## Acknowledgements

Argus grew from studying [pi](https://github.com/earendil-works/pi) as a
conceptual reference for a terminal tool-calling agent. This repository
implements its own smaller, dependency-free design.
