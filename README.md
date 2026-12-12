# argus

Kind: software
Created: 2026-12-05

A terminal coding agent with four tools, no runtime dependencies and a local
record of its work. Ask Argus to fix a bug, interrupt it, then check which
tests passed and whether their results still apply to your working tree.

## Start here

Use Node.js 22.9 or later. From this checkout, configure a provider once.

```bash
cp -n .env.example .env     # set OPENAI_API_KEY in .env or your shell
npm start -- --read-only
```

The template uses [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
over OpenAI Responses. [Configuration](#configuration) covers compatible
servers, model changes and proxies. Run `npm start -- doctor` to check Node,
configuration and endpoint reachability without sending credentials. A successful
diagnosis does not test your key or model.

## Interactive use

Keep your credentials here and replace `../my-project` with a trusted project.
Use a unique session name for each task.

```bash
npm start -- --cwd ../my-project --read-only --session invoice
```

Ask a question such as `Where does @src/invoice.mjs apply the discount?`
The model can list directories and read files under the starting folder.
To enable editing, exit and reopen that session.

```bash
npm start -- --cwd ../my-project --session invoice
```

Enter each line separately. Wait for the task to finish before reviewing it.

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
| Resume unfinished work | `/continue` after inspecting effects. Use `/resolve retry` or `/resolve abandon` for an uncertain attempt |
| Inspect a past turn | `/review 2` for turn 2, `/review 2 now` to compare it with today's tree |
| Manage sessions and model | `/sessions`, `/resume <name>`, `/new [name]`, `/model [id]` |
| Inspect limits and usage | `/status` for context, `/usage` for the session, `/usage 2` for turn 2 |
| More commands and shortcuts | `/help`, `/keys`, `/exit` |

Without flags, Argus resumes a recent session for the folder. Use `--new`
for a fresh TUI. Read-only starts fresh unless you name a session. See
[session recovery](docs/sessions.md) for interruption and storage details.

### Work on several projects

From the first project, start Argus with a name such as `argus --session 前端`.
During a request you can open a second tab without interrupting the first.

```text
/open 后端 ../backend
```

Send the next prompt in the new tab. Use Ctrl+T to see which conversation
needs approval or finished in the background. Use ↑/↓ and Enter, a digit
from 1 to 9, or press Ctrl+T twice to jump to the next tab. In the picker,
`n` creates a new conversation in the current folder. Esc goes back.

- `/open <name> [folder]` switches to an open tab, resumes a saved session or
  starts a new one. Paths are relative to the current tab, including spaces.
  A new conversation without a folder inherits the current working directory.
  A read-only launch stays in its original project.
- `argus --sessions` lists saved names and directories without loading a
  provider. Use `--cwd <dir>` to filter and `--json` for automation. Reopen
  two saved projects with `argus --open 前端 --open 后端`. This opens the
  first tab in front and starts no requests.
- `/tabs` opens the same picker. `/close` closes the current idle tab.
  `/exit` waits for you to settle other tabs and queued checks. Use
  `/verify clear` or `/check clear` to discard an unused check in its tab.
  Drafts and the open tab list live in memory. Reopen saved work by name.
- `/new` and `/resume` replace the current conversation. Use a distinct name
  per task. If another terminal committed first, use `/resume <name>`.
  For a rejected request in the same folder, review the restored draft and
  queued checks before sending it. If the saved conversation is no longer
  available, `/new <unused-name>` can carry that unsent draft into a fresh
  conversation in the same folder.

When a switch and more typing arrive together, review the held draft
before sending it. If the switch fails, the original tab stays selected
and the held text is available through ↑. If the destination already has a draft or is waiting
for approval, use ↑ to recall the extra text after leaving that state.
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
# Only for an unfinished task. Repeat checks you still require.
npm start -- --continue --session fix --verify "npm test"
```

### Check the result

`--check "npm test"` observes an exact shell command if it runs.
`--verify "npm test"` also requests it after editing and requires fresh
evidence. Repeat either flag for additional commands. In the TUI, register
`/check` or `/verify` before a prompt. Each supports `list` and `clear` and
applies to one turn. A skipped, altered or wrong-directory command cannot
satisfy a requirement. Later edits invalidate earlier checks.

### Review later

The footer's arrows show the latest reported request input and output.
`/status` separates that context from the sum of all reported requests.
Cache reads (`≡`) and writes (`✚`) are input details. Reasoning tokens (`✶`) are included in
output. A partial count means the provider reports could not be reconciled.

Use `argus --usage --session invoice` or add `--turn 2 --json` for a local
breakdown without prompts, commands or answers. `/usage 2` and `--turn 2`
also show each attempt in order, including retries, the pricing tier or the
reason no price is available. The cache share is total
read tokens divided by total input, including retries. Missing input or read
reports suppress the percentage. Some providers omit cache or reasoning
details. Partial values cover only reported counts.

The USD estimate uses [Astra Standard prices](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
and [30-minute cache writes](https://developers.openai.com/api/docs/guides/prompt-caching)
as of December 2026. Each eligible request is priced separately. Cache savings
compare the same input at ordinary rates, including the extra cost of writes.
This estimate excludes account discounts, taxes and unreported usage.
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

Settings load from the shell, the launch folder's `.env`, then
`~/.argus/.env` in descending priority. See [.env.example](.env.example)
for defaults and compatible Chat Completions servers. `--cwd` selects the
initial tool directory. Argus rejects an explicit target unrelated to the
saved working directory. It does not load the target's `.env`
or relocate a relative `ARGUS_HOME`.

Restart after changing configuration. Saved sessions keep their model.
Override it with `--model <id>` or `/model <id>`. Endpoint and protocol
remain separately configured. Responses uses `store: false` and local history.

For an HTTP proxy on Node 24, export settings before starting Node.

```bash
export NODE_USE_ENV_PROXY=1
export HTTPS_PROXY=http://127.0.0.1:8080   # use your proxy address
export HTTP_PROXY="$HTTPS_PROXY"
export NO_PROXY=localhost,127.0.0.1
npm start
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

```bash
npm link
(umask 077 && mkdir -p ~/.argus && cp -n .env.example ~/.argus/.env)
# configure your provider in ~/.argus/.env
argus doctor
argus --new
```

The linked command uses this checkout directly. For a private installation
independent of the checkout, build the archive in an empty directory and
install the resulting file on the destination machine.

```bash
npm run bundle -- ./dist
npm install --global --offline --ignore-scripts ./dist/argus-minimal-agent-*.tgz
argus --version
```

The package stays private. The bundle command tests a temporary installation
and writes a SHA-256 checksum beside the archive. It never publishes.

## Develop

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
