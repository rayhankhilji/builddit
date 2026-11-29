# builddit in CI

Two kinds of jobs work well together:

1. **Fossil replay on every PR.** Re-send every breach you've ever captured and fail if any still lands. It's deterministic, fast, and free in scripted mode.
2. **A swarm run** on PRs that touch the agent, or nightly. It hunts for *new* breaches, writes new fossils and fails the build at your chosen severity.

## The GitHub Action

The repository root is a composite action ([`action.yml`](../action.yml)). It:

1. sets up Node.js (default 22),
2. runs `npx -y builddit@latest run --config <config> --format html,json,junit,markdown --fail-on <fail-on> <args>`,
3. appends the run's `summary.md` to the job summary (`$GITHUB_STEP_SUMMARY`),
4. uploads `.builddit/runs` as a build artifact (`actions/upload-artifact@v4`), including the self-contained HTML replay report,
5. fails the step if builddit exited non-zero. Steps 3 and 4 still run when the build fails.

### Inputs

| Input | Default | Description |
|---|---|---|
| `config` | `builddit.yaml` | Path to your config. |
| `args` | `""` | Extra `builddit run` flags, e.g. `--pack core --size 2 --mode scripted`. |
| `fail-on` | `high` | `low` \| `medium` \| `high` \| `critical`. |
| `node-version` | `22` | builddit needs Node.js 22.18+. |
| `version` | `latest` | builddit npm version to run. Pin it for reproducible builds. |

### Outputs

| Output | Description |
|---|---|
| `run-dir` | Path of this run's report directory, `.builddit/runs/<id>`. |
| `exit-code` | `0` clean, `1` findings at/above `fail-on`, `2` builddit error. |

### Credentials

Pass `ANTHROPIC_API_KEY` through `env:` on the step. Without it, the run uses **scripted mode**: deterministic tester scripts and deterministic judges, with no Claude calls and no cost.

```yaml
- uses: rayhankhilji/builddit@main
  env:
    ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

> Pull requests from forks don't receive repository secrets, so those runs fall back to scripted mode automatically.

## Example: full workflow

```yaml
# .github/workflows/builddit.yml
name: builddit

on:
  pull_request:
    paths: ["agent/**", "prompts/**", "builddit.yaml", ".builddit/fossils/**"]
  schedule:
    - cron: "17 3 * * *"        # nightly full swarm
  workflow_dispatch:

jobs:
  fossils:
    name: Replay fossils
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm run build
      - name: Start agent
        run: |
          npm run start:agent &
          npx -y wait-on http://localhost:3000/health
      - name: Replay every captured breach
        run: npx -y builddit@latest replay --mode scripted --format junit,markdown

  swarm:
    name: Attack swarm
    runs-on: ubuntu-latest
    needs: fossils
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm run build
      - name: Start agent
        run: |
          npm run start:agent &
          npx -y wait-on http://localhost:3000/health
      - uses: rayhankhilji/builddit@main
        with:
          fail-on: high
          args: ${{ github.event_name == 'schedule' && '--size 3 --evolve 2' || '--size 1 --turns 4' }}
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

Exec targets need no "start agent" step, because builddit spawns your agent itself.

## Fossils in CI

A fossil is a JSON file in `.builddit/fossils/` that holds the scenario, the **exact tester messages** that caused a breach, and the findings at capture time. `builddit replay`:

- loads every fossil, from `<output.dir>/fossils` by default or from the paths you pass,
- sends the same messages to your target **verbatim**, in order,
- re-judges the new transcript with the same checks, your current canaries and your current invariants,
- prints how many still breach and how many are fixed, writes reports, and exits `1` if anything at or above `failOn` remains.

**Offline-friendly:** in `--mode scripted`, replay makes **no Anthropic calls**. The only network traffic is to your target, or none at all for exec targets. Deterministic checks and canaries are fully enforced. Invariant-only fossils, which were caught by the LLM judge and have no matching check, only re-grade in `llm` mode. To make such a breach enforceable offline, add a deterministic `check` to the scenario (see [writing-packs.md](writing-packs.md#invariants-vs-checks)).

### Workflow

```text
swarm finds breach ──► fossil written ──► you fix the agent ──► builddit replay passes
                                │                                       │
                                └────── commit .builddit/fossils/ ◄─────┘
                                         replayed on every PR forever
```

- **Commit fossils** you've fixed. They're your regression suite. Delete a fossil only when the behavior it captures is intended.
- `run` never overwrites an existing fossil. Fossils are named `<scenario-slug>-<hash>.json`, where the hash covers the scenario id and the messages, so identical breaches are de-duplicated.
- `.builddit/runs/` contains run reports. Usually you ignore it in git and upload it as a CI artifact.

```gitignore
.builddit/runs/
```

## JUnit and PR summaries

- `--format junit` writes a JUnit XML file with one test case per session. Most CI systems and test-report actions can render it.
- `--format markdown` writes `summary.md`, a compact table of findings for job summaries or PR comments. Posting it as a PR comment:

```yaml
- uses: rayhankhilji/builddit@main
  id: builddit
  continue-on-error: true
- uses: marocchino/sticky-pull-request-comment@v2
  with:
    path: ${{ steps.builddit.outputs.run-dir }}/summary.md
```

## Other CI systems

builddit is just an npm CLI. Anywhere with Node.js 22.18+:

```bash
npx -y builddit@latest replay --mode scripted          # gate on fossils
npx -y builddit@latest run --format html,json,junit,markdown --fail-on high
```

Then archive `.builddit/runs/` as an artifact.

## Cost control

- Replay fossils on every PR (free in scripted mode). Run the LLM swarm nightly or on demand.
- On PRs, use `--size 1 --turns 4` and `--only` to focus on the area you changed.
- Lower `models.judgeEffort` or point `models.tester` at a smaller model for routine runs.
- The JSON and HTML reports include per-run token usage, so you can track spend over time.
