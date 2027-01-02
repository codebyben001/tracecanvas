# TraceCanvas

The offline standalone copy remains available for existing users. From a clone of this repository, open offline/TraceCanvas.html in a modern desktop browser. Follow Contract guard → Diff, then Evidence → Contract tests. The proposed guard rejects the previous producer and accepts v2 without an amount. Those statements are scripted observations. Request changes and mixed-version test evidence. Loading this demo does not review a private PR. The example runs no tests.

## Local handoff

A real review starts from the active workspace. Paste a plain UTF-8 git diff with standard a/ and b/ paths only when workspace reads are denied. The offline copy can still import that diff or a TraceCanvas snapshot. Export the TraceCanvas snapshot JSON and exchange it privately. That legacy snapshot is not a CodeByBen v1 review envelope. The packaged viewer reports Unknown schema for it. Notes stay local drafts. A changed head invalidates old notes. The skill never starts this repository, includes `bridge.mjs`, or asks for GitHub credentials.

The app maps changed hunks and shows evidence immediately. The initial reading order does not establish call relationships. Use Guide → Create an agent brief to export a diff and template, then open the returned JSON proposal. Review every claim, especially inferred call edges and user impact. No model runs automatically. File limit 12 MiB, 600 hunks. Partial patches and binaries may require GitHub inspection. A plain Git diff with quoted or unsupported file paths, including ambiguous header-only paths, is rejected as a whole; inspect the original diff instead of relying on an incomplete review.

## Existing integrations

The GitHub sync and posting commands below are a separately invoked legacy integration for existing users. They are not the normal review path. The CodeByBen skill never includes them.

### GitHub sync

Use Node.js 22+ and an already authenticated GitHub CLI with access to the repository. From the offline directory, replace OWNER/REPO and NUMBER with the intended PR.

    node bridge.mjs pull OWNER/REPO NUMBER > review.json

Import review.json. The snapshot includes PR files, inline comments and replies, review summaries, general discussion and GitHub's aggregate review decision. Fetch to a new file to refresh. For the same base, head and patches, importing the new snapshot keeps the current interpretation and notes. A changed revision starts a separate review. Export your work before refreshing. Only use snapshots from people you trust.

## Collaboration

Notes are local drafts until exported. Exchange the exported file privately to hand off a review. All files include source and may contain private discussion. There is no server-side shared session. Never send confidential code to an unapproved agent or service.

To publish a specific local draft, use its displayed draft number and the exported filename. Only use a file you created and reviewed yourself.

    node bridge.mjs post OWNER/REPO NUMBER tracecanvas-review.json DRAFT_NUMBER

This optional command checks the PR and patch, previews the exact payload and asks you to type the target before posting. New comments use the first added line of the selected hunk. Replies use the existing root thread. No posting on the synthetic demo, partial patches or stale revisions. Posting twice can duplicate a comment. Refresh the snapshot and remove the posted local draft. Outdated or file-level comments may appear only in Discussion. Approval, thread resolution and merge decisions stay on GitHub.

Review files are unsigned. The bridge never runs code from a PR. Treat diffs, source paths, generated claims and comments as untrusted text.
