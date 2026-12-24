# TraceCanvas

The active product is one skill from [codebyben001/codebyben.dev](https://github.com/codebyben001/codebyben.dev). Install CodeByBen 2.0.0 from [https://codebyben.dev/plugin](https://codebyben.dev/plugin). That page lists host install commands. It is not a Review menu. After install, start a fresh session, paste `Review this change visually`, and check that one CodeByBen skill is enabled. If you see an older copy, save your edits before disabling it. The skill delivers instructions and bundled static resources. It never starts this repository, uploads a person’s work here, or requires this checkout.

This repository remains the source for the hosted synthetic canvas and the offline standalone copy.

## In the release path

This tool has one job on the [release path](https://codebyben.dev/path): Review the contract change. The catalog station is a synthetic review. Before it: Redline finishes the security check. After it: CaseQuay compares the review answers. The samples are scripted. No live model was scored. The invented migration stays BLOCK because its checkpoint is stale. A person decides production. Passing checks grant no release authority. The combined command is `node catalog/release-path.mjs` in the codebyben.dev repository.

The catalog station opens the [board](https://codebyben.dev/docs/tracecanvas). The canvas is a second click, at [https://codebyben.dev/tracecanvas](https://codebyben.dev/tracecanvas). The skill routing note is at [https://codebyben.dev/agents/tracecanvas](https://codebyben.dev/agents/tracecanvas). The review is synthetic. No tests run on the page. Loading the demo does not review a private PR. Do not post a review from the demo.

TraceCanvas opens a change as a diagram, a sequence, and a user walkthrough. Select a change to read its diff and the evidence beside it.

The files under `site/` are the hosted page and its diagram modules. The files under `offline/` are the desktop copy. The GitHub posting bridge is a separately invoked legacy integration. The skill never includes it.

```bash
git clone https://github.com/codebyben001/tracecanvas.git
cd tracecanvas
node scripts/check.mjs
```

## Reproduce the example

Open the public page. Follow Contract guard → Diff, then Evidence → Contract tests. The proposed guard rejects the previous producer and accepts v2 without an amount. Those statements are scripted observations in the invented sample. Request changes. The example runs no tests.

The public canvas stays on that invented contract change.

## Existing integrations

The offline standalone copy remains available for existing users. Open `offline/TraceCanvas.html` in a modern desktop browser. Import a git diff or an exported TraceCanvas snapshot. The offline README describes import, export, and the separately invoked legacy GitHub bridge.

A TraceCanvas export uses the legacy snapshot schema (`head`, `files`, `proposal`, notes). The packaged CodeByBen viewer accepts only the closed v1 `job=review` envelope. Importing a legacy offline export into that viewer reports Unknown schema. This repository ships no converter. Tests keep a synthetic mapping for local assertions. That mapping is not a product command.

A real review starts from the active workspace. Paste a diff into the installed CodeByBen skill only when workspace reads are denied. Exchange an exported CodeByBen review privately. That handoff does not start the bridge, ask for GitHub credentials, or post comments.

## Checks

`node scripts/check.mjs` is the hermetic clone check. It needs no external viewer and no site checkout.

```bash
node scripts/check.mjs
node scripts/privacy-check.mjs
```

Portable compatibility is a separate command. Point `CODEBYBEN_SITE_CANDIDATE` at a checkout of codebyben.dev at `7aca2ac1947ed4907e3fedcf43cf9c3b6b7b3ed9`. The suite checks that Git HEAD, then package, manifest, viewer, and archive parity, then opens the pinned viewer.

```bash
CODEBYBEN_SITE_CANDIDATE=/path/to/codebyben.dev node --test test/portable-compatibility.test.mjs
```

The bridge never runs code from a pull request. Do not post a review from the synthetic demo.
