# evidence

Turns real command output into publishable images with provenance.

It takes a **command**, never content. There is no field in its config for
supplying your own output — that absence is the point. The config schema is
strict, so an unknown key such as `content` or `html` fails to parse rather than
being quietly ignored.

## Why

A screenshot of a terminal is read as proof. It is also trivially forgeable:
render some HTML that looks like a shell, screenshot it, and nobody can tell.
This tool removes the shortcut, so producing a fake requires editing the tool
itself rather than editing a config.

## What you get

Every capture writes a pair:

- `<name>.png` — the real output, with a footer burned in: command, exit code,
  UTC timestamp, git SHA, platform, and whether CI verified it
- `<name>.json` — the same fields plus the complete raw stdout, so a reader who
  doubts the image can re-run the command and compare

## Usage

```bash
evidence init      # detect the project, write evidence.config.json
evidence capture   # run each command, render, write manifests
evidence verify    # fail if code changed and evidence did not
```

`lint` is the gate between capture and publish. The other commands guarantee
that artifacts on disk are real; they guarantee nothing about what ends up
embedded in a post. So every image a post references must either resolve to a
captured artifact with a manifest, or be declared by the author:

```yaml
---
images:
  "diagram.png": explanation   # a diagram, not a real run
  "hero.jpg": decoration       # claims nothing
---
```

`explanation` and `decoration` are the only values an author may assign.
**`evidence` is not**, because that is the claim a manifest exists to back.
Silence is not a pass: an undeclared image with no manifest fails.

It resolves `raw.githubusercontent.com` URLs back to local paths, since
embedding by URL rather than path would otherwise walk straight around it.

`verify --ci-only` skips captures that need Docker and leaves them marked
`captured-locally`, because claiming a verification that never happened would
defeat the purpose.

## Verification is staleness, not diffing

Real output varies. The same unchanged test suite reported `5.805s`, `16.043s`,
`10.729s` and `13.674s` across four runs. Diffing that in CI flakes on every
run, goes permanently red, and gets switched off — leaving a green-looking
process nobody runs.

So `verify` compares the manifest's git SHA against the capture's `dependsOn`
globs. If the code moved and the evidence did not, it fails. No scrubbers, no
normalization, no re-running.

## Requirements

Node 20+. Playwright's chromium (`npx playwright install chromium`).

## License

MIT — see [LICENSE](LICENSE).
