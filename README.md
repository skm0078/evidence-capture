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

An `images:` key with nothing under it declares nothing — it is what is left
after copying the block above and deleting the examples, and it reads the same
as having no key at all rather than refusing the post.

Some embeds cannot be resolved here at all — an MDX `<Image src={heroImage} />`
is resolved by a bundler, and a reference-style image whose label has no
definition points at nothing. Those are reported rather than skipped, and they
are declarable too: the key is the ref exactly as the FAIL line prints it,
braces and all.

```yaml
---
images:
  "{heroImage}": explanation
---
```

It reads every embed form a post can use — markdown, reference-style,
`<img>`, the `<image>` and MDX `<Image>` spellings of it, `<picture>`/`srcset`,
and the dev.to `cover_image` key — because a
fabricated screenshot is embedded with whichever one the platform accepts. It
resolves a path or a URL back to the local evidence directory, since embedding
by URL rather than path would otherwise walk straight around it. Percent escapes
are decoded first: `evidence/caf%C3%A9.png` and `evidence/load%20test.png` are
what an editor writes on paste or drag-drop, and they name the same files their
plain spellings do.

An inline `data:` image is declared, never captured. It carries its own bytes, so
there is no file to point at and no manifest that could ever back it — and
exempting it would have made base64 the one spelling the gate had nothing to say
about. The destination is the image itself, so the ref is printed as the media
type and a short digest of the bytes, which is what goes in the declaration:

```yaml
---
images:
  "data:image/png;sha256-0123abcd": decoration
---
```

Edit those bytes and the digest changes, which is a declaration going stale
rather than a declaration silently covering a different image.

Image refs inside code are not embeds. Fenced blocks — including ones indented
under a list item, with tabs or with spaces, written inside a block quote, or
opened on the marker line itself as `` - ```bash `` — four-space indented
blocks, inline code spans, HTML comments, and markdown written inside a `<pre>`
or `<script>` block are all skipped, and the number skipped is printed, so a
skip is never silent.

A code span and an inline `<!--` reach only to the end of the block they sit in,
because that is as far as any renderer parses inlines at a time. A sentence
naming the comment opener therefore stays a sentence: it cannot pair with a real
`<!-- draft note -->` further down and blank an embed between the two.

An evidence claim is checked rather than counted: the manifest is opened and
validated against its schema, and the image file itself has to exist. A
manifest-shaped filename with nothing behind it does not pass.

Every run prints what it examined — the encoding, the line count, and where
every ref went — on a pass as much as on a failure. A gate that says nothing
cannot be distinguished from a gate that read nothing. There is one finding line
per destination, so a post that embeds the same file twice says so on its own
line rather than quietly counting it once.

The whole report — census, findings, summary and remedies — goes to stdout, and
the exit code carries the verdict. stderr is left for what is not a report: a
usage message, an unreadable config, a contained library warning.

## Known limitations

The gate models a renderer; it is not one. These are the places the model is
known to differ, listed so you can judge how far to trust a pass. Most of them
run one way — the gate reports **no image** where a renderer might still publish
one, which is a silent pass. Where the skip happens because something was
masked, it is counted in the "image refs inside code ignored" line; where it
happens because a tag was walked past, nothing marks it, and those are called
out below. Four run the other way — they report or refuse where a renderer
publishes cleanly — and each of those is marked. The first entry runs a third
way again: it passes, on a manifest that describes a different file.

**It reads the directory, not the repository.** URL resolution matches the
configured evidence directory anywhere in the path. A URL pointing at another
repository's copy of the same filename resolves to the local manifest, which
proves nothing about what the published post renders. Same for a URL on a host
you do not control.

**Some HTML block forms are not modelled** *(fails a correct post)*. Markdown
inside `<pre>`, `<script>`, `<style>` and `<textarea>` is treated as literal
text, which is what a renderer does. Markdown inside the other block-level HTML
forms — `<div>`, `<table>`, `<details>` and the rest — is still scanned, so a
markdown image written directly under a `<summary>` with no blank line before
it is reported, even though a CommonMark renderer publishes the characters
rather than the image. That direction was chosen deliberately: reporting is
recoverable, skipping is not, and the platforms disagree with each other about
that shape anyway.

**Inline HTML is matched more loosely than CommonMark allows.** A `<` in prose
followed by a letter, with a `>` later on the same paragraph, is read as a tag
and skipped over. An image written between those two characters is not reported,
and nothing counts it.

**A tag carrying no attributes at all is prose.** `The <Image> component wants a
width` is a sentence, and an `<img>` with nothing on it displays no image, so
neither is treated as an embed. A tag that carries attributes but no source this
tool can read — including a JSX spread — is still reported, because a spread does
carry a source and a sentence does not, and the two are the same shape from here.
That report names backticks as one of its remedies for the same reason, and the
ref it prints (`<img>`) is a declaration key like any other.

**Backticks and comment markers inside an HTML block still mask.** A backtick
pair inside a `<pre>` block blanks what it encloses, and a `<!-- … -->` there
blanks itself, even though a renderer would not. A `<!--` that opens a line
inside one and never closes refuses the post outright, for the same reason it
does anywhere else: with no closer, comment and prose below it are the same
text.

**Backtick runs are paired by length within a block.** A code span may cross a
hard wrap, as CommonMark says, but only as far as the blank line, list item,
heading or change of quote depth that ends the block — a renderer parses inlines
one block at a time, and so does this. Backticks written inside a tag are not
delimiters at all, so an MDX template literal in a `src` is left intact. Two
divergences remain inside that bound: a backslash-escaped backtick is still read
as a delimiter, and an odd number of backticks in one block can pair the wrong
two. Either can blank an embed, and either way it is counted as ignored rather
than passing in silence.

**An abrupt-closing comment is not recognised** *(fails a correct post)*.
CommonMark ends a comment at `<!-->` and `<!--->`; this tool looks for `-->`
and does not. Written mid-line with no `-->` after it the marker is read as
prose, which is the same answer a renderer gives; written at the start of a
line it refuses the post, and with a `-->` further down it blanks everything in
between.

**`<base href>` is ignored,** so a relative path is resolved as written rather
than against a document base the post may have set.

**A link reference definition inside a block quote is missed** *(fails a
correct post)*. CommonMark puts one in the document's reference map wherever it
is written, so `> [shot]: evidence/shot.png` defines `shot` for the whole post.
This tool reads definitions only at the margin, so an image using that label is
reported as a label with no definition — a FAIL on an image that does publish.
Written unquoted, the same definition resolves.

**Inline SVG `<image>` is reported as unreadable** *(fails a correct post)*. An
`<image>` tag is treated as the HTML `img` it becomes in a document body;
inside `<svg>` it uses `href` rather than `src`, so the gate says it cannot
check it instead of resolving it. Like every embed it cannot read, it can be
declared under the ref as printed.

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
