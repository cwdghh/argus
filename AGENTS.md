# Working with argus

Work in the current checkout. Follow the original workspace's shared
`AGENTS.md` when present, including from a worktree. For a checkout under
`projects/`, that file is two levels above the repository. See the [README](README.md)
for setup and [STATUS](STATUS.md) when resuming work.

## Project constraints

- Follow the [current product priority](docs/product-direction.md#current-priority)
  when choosing between CLI work and another frontend.
- Keep the terminal agent easy to read, with clear boundaries and descriptive
  names. Prefer another focused module when squeezing code together would hurt clarity.
- Keep the runtime dependency-free and the default tools limited to `read`,
  `write`, `edit` and `bash`. Prefer refining an existing tool. Use the
  [admission criteria](docs/tool-surface.md) for a fifth tool or a dependency.
- For repository changes use the [reading guide](docs/self-updating.md#what-to-read)
  and [module map](docs/architecture.md#module-map) as needed. Tool changes
  follow the [registry contract](docs/tools.md#registry-contract) and
  [tool change checks](docs/tools.md#adding-or-changing-a-tool). Update affected
  defaults, tests, tool list, design decisions and documentation in the same change.
  Document new concepts and dependencies as part of the change that introduces them.

## Working agreements

- Keep each fact in its [owning document](docs/self-updating.md#fact-ownership).
  Link to it elsewhere. Record changes and checks actually run in [PROGRESS](PROGRESS.md).
  Add entries and dated corrections above existing records and preserve history.
- Apply [verification by scope](docs/conventions.md#verification).
  Keep unverified results distinct from completed checks.
- The human reviews and commits by default. An explicit request to commit
  or tag the finished outcome authorizes that local action.
