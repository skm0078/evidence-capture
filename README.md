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

It reads every embed form a post can use — markdown, reference-style,
`<img>`, the `<image>` and MDX `<Image>` spellings of it, `<picture>`/`srcset`,
and the dev.to `cover_image` key — because a
fabricated screenshot is embedded with whichever one the platform accepts. It
resolves a path or a URL back to the local evidence directory, since embedding
by URL rather than path would otherwise walk straight around it.

Image refs inside code are not embeds. Fenced blocks — including ones indented
under a list item or written inside a block quote — four-space indented blocks,
inline code spans, HTML comments, and markdown written inside a `<pre>` or
`<script>` block are all skipped, and the number skipped is printed, so a skip is
never silent.

An evidence claim is checked rather than counted: the manifest is opened and
validated against its schema, and the image file itself has to exist. A
manifest-shaped filename with nothing behind it does not pass.

Every run prints what it examined — the encoding, the line count, and where
every ref went — on a pass as much as on a failure. A gate that says nothing
cannot be distinguished from a gate that read nothing.

## Known limitations

The gate models a renderer; it is not one. These are the places the model is
known to differ, listed so you can judge how far to trust a pass. Most of them
run one way — the gate reports **no image** where a renderer might still publish
one, which is a silent pass. Two run the other way and report an image that would
not publish; those are marked.

**It reads the directory, not the repository.** URL resolution matches the
configured evidence directory anywhere in the path. A URL pointing at another
repository's copy of the same filename resolves to the local manifest, which
proves nothing about what the published post renders. Same for a URL on a host
you do not control.

**Some HTML block forms are not modelled** *(reports too much)*. Markdown inside
`<pre>`, `<script>`, `<style>` and `<textarea>` is treated as literal text, which
is what a renderer does. Markdown inside the other block-level HTML forms —
`<div>`, `<table>` and the rest — is still scanned, so an image written there is
reported even though a renderer would publish the characters rather than the
image. That direction was chosen deliberately: reporting is recoverable, skipping
is not.

**Inline HTML is matched more loosely than CommonMark allows.** A `<` in prose
followed by a letter, with a `>` later on the same paragraph, is read as a tag
and skipped over. An image written between those two characters is not reported.

**Backticks and comment markers inside an HTML block still mask.** A backtick
pair or a `<!--` written inside a `<pre>` block blanks what follows it, even
though a renderer would not.

**A code span must open and close on one line** *(reports too much)*. CommonMark
lets one cross a line break; this does not. An image inside a span
written across two lines is reported. Put the span on one line and it is skipped.
The trade is deliberate:
crossing lines would let a stray backtick pair with another several lines away
and blank an embed in between, and that error has no remedy the author can be
offered.

**`<base href>` is ignored,** so a relative path is resolved as written rather
than against a document base the post may have set.

**Link reference definitions are read wherever they appear,** including inside a
block quote, where a renderer may not treat them as definitions.

**Inline SVG `<image>` is reported as unreadable.** An `<image>` tag is treated as
the HTML `img` it becomes in a document body; inside `<svg>` it uses `href`
rather than `src`, so the gate says it cannot check it instead of resolving it.

None of these are being chased one at a time. Each patch narrows the gap between
this scanner and a real renderer by guessing at the renderer, and a wrong guess
turns into a failure on a correct post — which is the way a gate gets switched
off, after which it protects nothing at all.

### Exit codes

| code | meaning | who fixes it |
| --- | --- | --- |
| `0` | examined, clean | nobody |
| `1` | examined, and the answer is no: a violation, or a post that could not be parsed | the author |
| `2` | no verdict was reached: unreadable config, bad invocation, a fault in this tool | whoever runs it |

The split matters in CI. With one non-zero code, "this post contains an image
nobody captured" and "the gate did not run on this machine" look identical, and
the second one is what eventually gets a gate marked `continue-on-error` —
after which it is green on real violations too.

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
