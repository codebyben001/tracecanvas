# TraceCanvas

## In the release path

This tool has one job on the [release path](https://codebyben.dev/path): Review the contract change. The catalog station is a synthetic review. Before it: Redline finishes the security check. After it: CaseQuay compares the review answers. The samples are scripted. No live model was scored. The combined command is `node catalog/release-path.mjs` in the codebyben.dev repository.

The catalog station opens the [board](https://codebyben.dev/docs/tracecanvas). The canvas is a second click, at [https://codebyben.dev/tracecanvas](https://codebyben.dev/tracecanvas). The review is synthetic. No tests run on the page. Do not post a review from the demo.

TraceCanvas opens a change as a diagram, a sequence, and a user walkthrough. Select a change to read its diff and the evidence beside it.

The files under `site/` are the hosted page and its diagram modules. The files under `offline/` are the desktop copy, including the GitHub bridge.

```bash
git clone https://github.com/codebyben001/tracecanvas.git
cd tracecanvas
```

## Open the hosted page

Open the public page. Follow Contract guard → Diff, then Evidence → Contract tests. The proposed guard rejects the previous producer and accepts v2 without an amount. Request changes. The example runs no tests.

## Open the offline copy

Open `offline/TraceCanvas.html` in a modern desktop browser. Run the GitHub bridge from the `offline` directory. The offline README describes import, export, and the optional GitHub bridge.

## Checks

```bash
node scripts/check.mjs
node scripts/privacy-check.mjs
```

The bridge never runs code from a pull request. Do not post a review from the synthetic demo.
