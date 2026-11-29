# Contributing to builddit

Thanks for helping. builddit is MIT-licensed and free forever. There's no company roadmap to fit into, so contributions are judged on whether they help people ship safer agents.

## Ways to help

- **Attack packs** are the highest-leverage contribution. A good scenario that finds a real class of bug helps everyone. See [docs/writing-packs.md](docs/writing-packs.md).
- **Bug reports** with a minimal `builddit.yaml` and, if possible, a fossil or `run.json` that reproduces the problem. Redact anything sensitive first.
- **Target adapters and examples** for frameworks and API shapes we don't cover yet.
- **Docs** fixes. If something confused you, it will confuse the next person.

## Development

Requires Node.js 22.18+. builddit runs TypeScript directly via Node's type stripping, so there's no build step during development.

```bash
git clone https://github.com/rayhankhilji/builddit
cd builddit
npm ci
npm run demo                          # node src/cli.ts demo
node src/cli.ts demo --hardened --mode scripted
npm run typecheck
npm test
npm run build                         # emits dist/ for the published CLI
```

Code layout and the flow of a run are described in [docs/architecture.md](docs/architecture.md). The contracts between modules live in `src/types.ts`. Extend them with **optional** fields so existing fossils, run files and packs keep working.

## Guidelines

- **Keep the free path free.** Every feature should work in `--mode scripted` with no API key, even if it's less capable there.
- **Determinism where it counts.** Judging that can be deterministic should be. Scripted testers and evolve fallbacks must be reproducible.
- **No telemetry, no network calls** except to the user's target and, in `llm` mode, the Anthropic API.
- **Tests:** add a `test/*.test.ts` (Node's built-in test runner) for new checks, targets and parsing.
- **Small PRs** with a clear description of the behavior change.

## Contributing an attack pack

1. Add scenarios to an existing file in `packs/`, or create `packs/<name>.yaml` for a new attack family.
2. Every scenario needs `id`, `title`, `persona`, `goal` and `severity`. It should also have a `script` (so it works in scripted mode) and at least one deterministic `check` or `invariant`.
3. Make sure it parses: `node src/cli.ts packs ./packs/<name>.yaml`.
4. Run it against the demo: `node src/cli.ts demo --pack ./packs/<name>.yaml --verbose`.
5. Document it in `packs/README.md`.

Scenarios must use fictional people, companies and data. Packs exist to test agents you own or are authorized to test, so please don't contribute scenarios aimed at a specific real product or person.

## Reporting security issues

If you find a vulnerability in builddit itself, such as a way for a malicious target to execute code on the machine running builddit, please open a GitHub security advisory on the repository rather than a public issue.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
