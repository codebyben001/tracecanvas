import assert from "node:assert/strict";
import {
  existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as hostedModel from "../site/model.mjs";
import * as offlineModel from "../offline/model.mjs";
import { sample } from "../site/sample.mjs";

const { hunks, idOf, validate } = hostedModel;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function prefixed(line) {
  return /^[ +\-\\]/.test(line) ? line : ` ${line}`;
}

function parsePatch(patch) {
  const text = patch.replaceAll("\r\n", "\n");
  const header = text.split("\n")[0];
  const lines = text
    .split("\n")
    .slice(1)
    .filter(Boolean)
    .map(prefixed);
  return { header, lines };
}

function sourceHunks(files) {
  return files.map((file) => {
    const parsed = parsePatch(file.patch);
    return { path: file.filename, header: parsed.header, lines: parsed.lines };
  });
}

function mapV1(files, proposal, meta) {
  const sources = sourceHunks(files);
  const byLegacy = new Map();
  const mappedFiles = sources.map((source, index) => {
    const id = `h${index + 1}`;
    byLegacy.set(idOf(source.path, source.header), {
      id,
      path: source.path,
      header: source.header,
    });
    return {
      path: source.path,
      status: " M",
      hunks: [{ id, header: source.header, lines: source.lines }],
    };
  });
  const evidence = sources.map((source, index) => ({
    id: `e${index + 1}`,
    kind: "observed",
    locator: source.path,
    observation: source.header,
  }));
  const findings = (proposal?.steps ?? []).map((step, index) => {
    const located = byLegacy.get(step.id);
    assert.ok(located, step.id);
    return {
      id: `f${index + 1}`,
      hunk: located.id,
      severity: step.label === "Contract guard" ? "high" : "medium",
      claim: step.claim,
      impact: step.impact,
      test: step.action,
      control: "Keep the previous producer accepted until both readers are covered.",
      evidenceIds: (step.evidence ?? []).map((legacyId) => {
        const evidenceHunk = byLegacy.get(legacyId);
        assert.ok(evidenceHunk, legacyId);
        const evidenceIndex = mappedFiles.findIndex((file) => file.path === evidenceHunk.path);
        return `e${evidenceIndex + 1}`;
      }),
    };
  });
  const flow = (proposal?.steps ?? []).flatMap((step, index) =>
    (step.links ?? []).map((legacyId) => {
      const target = byLegacy.get(legacyId);
      assert.ok(target, legacyId);
      return {
        from: mappedFiles[index].path,
        to: target.path,
        hunk: mappedFiles[index].hunks[0].id,
        kind: "inferred",
      };
    }),
  );
  return {
    version: 1,
    job: "review",
    source: meta.source,
    scope: meta.scope,
    revision: meta.head,
    outcome: "REPORTED",
    summary: meta.summary,
    evidence,
    gaps: meta.gaps,
    next: "A person reviews the findings.",
    details: {
      base: meta.base,
      head: meta.head,
      files: mappedFiles,
      findings,
      flow,
    },
    byLegacy,
    sources,
  };
}

function reuseNotes(notes, nodes, head, noteHead) {
  if (head !== noteHead) return [];
  const ids = new Set(nodes.map((node) => node.id));
  return notes.filter(
    (note) =>
      ids.has(note.id) &&
      nodes.some((node) => node.path === note.path && node.header === note.header),
  );
}

function walk(dir, hits = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, hits);
    else hits.push(path);
  }
  return hits;
}

describe("portable review compatibility", () => {
  test("synthetic model preserves path, header, line maps and evidence", () => {
    const network = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (...args) => {
      network.push(args);
      throw new Error("network");
    };
    try {
      const nodes = hunks(sample.files);
      const mapped = mapV1(sample.files, sample.proposal, {
        source: "example",
        scope: "tracecanvas-sample",
        base: "unknown",
        head: sample.head,
        summary: sample.proposal.summary,
        gaps: ["No tests run here."],
      });
      const sources = sourceHunks(sample.files);
      assert.equal(sample.example, true);
      assert.equal(sample.head, "example-contract-review-2");
      assert.equal(nodes.length, 6);
      assert.equal(mapped.details.files.length, sources.length);
      for (const [index, node] of nodes.entries()) {
        assert.equal(node.id, idOf(node.path, node.header));
        const source = sources[index];
        const file = mapped.details.files[index];
        const located = mapped.byLegacy.get(node.id);
        assert.equal(source.path, node.path);
        assert.equal(source.header, node.header);
        assert.equal(file.path, source.path);
        assert.equal(file.hunks[0].header, source.header);
        assert.deepEqual(file.hunks[0].lines, source.lines);
        assert.equal(located.path, source.path);
        assert.equal(located.header, source.header);
        assert.match(located.id, /^h[1-9][0-9]*$/);
        assert.notEqual(located.id, node.id);
      }
      const guard = mapped.details.findings.find(
        (finding) => mapped.details.files.find((file) => file.hunks[0].id === finding.hunk).path ===
          "contracts/envelope.ts",
      );
      assert.equal(
        mapped.details.files.find((file) => file.hunks[0].id === guard.hunk).hunks[0].header,
        sources.find((source) => source.path === "contracts/envelope.ts").header,
      );
      assert.equal(
        guard.evidenceIds.some((id) => mapped.evidence.find((entry) => entry.id === id).locator === "tests/contract.test.ts"),
        true,
      );
      assert.equal(validate(sample.proposal, nodes, sample.head), sample.proposal);
      assert.deepEqual(network, []);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("legacy TraceCanvas snapshot keys are not a CodeByBen review envelope", () => {
    const legacy = {
      head: sample.head,
      files: sample.files,
      title: sample.title,
      example: sample.example,
      proposal: sample.proposal,
    };
    assert.equal("version" in legacy, false);
    assert.equal("job" in legacy, false);
    assert.equal("details" in legacy, false);
    assert.equal(typeof mapV1, "function");
    assert.equal(typeof reuseNotes, "function");
  });

  test("old producer rejection and missing amount are scripted observations", () => {
    const guard = sample.proposal.steps.find((step) => step.label === "Contract guard");
    const tests = sample.proposal.steps.find((step) => step.label === "Contract tests");
    assert.match(guard.claim, /rejects it/);
    assert.match(guard.claim, /without payload\.amount/);
    assert.match(guard.impact, /Rejects old events/);
    assert.match(sample.proposal.summary, /scripted|review examples|No tests run/i);
    assert.match(sample.proposal.summary, /No tests run here/);
    assert.match(tests.claim, /proposed assertions/);
    assert.equal(sample.example, true);
    const page = readFileSync(join(root, "site/tracecanvas.html"), "utf8");
    assert.match(page, /Can the new worker read old events/);
    assert.match(page, /No tests run here/);
    assert.doesNotMatch(page, /reviews a private PR/i);
  });

  test("identical hunk headers stay distinct and a renamed path changes identity", () => {
    const header = "@@ -1,1 +1,1 @@";
    const files = [
      { filename: "src/a.ts", patch: `${header}\n-a\n+b` },
      { filename: "src/b.ts", patch: `${header}\n-c\n+d` },
    ];
    const nodes = hunks(files);
    assert.equal(nodes[0].header, header);
    assert.equal(nodes[1].header, header);
    assert.equal(nodes[0].id, idOf("src/a.ts", header));
    assert.equal(nodes[1].id, idOf("src/b.ts", header));
    assert.notEqual(nodes[0].id, nodes[1].id);
    const mapped = mapV1(files, null, {
      source: "supplied",
      scope: "identical-headers",
      base: "unknown",
      head: "head-1",
      summary: "Two files share one hunk header.",
      gaps: ["No tests run here."],
    });
    assert.equal(mapped.details.files[0].hunks[0].header, mapped.details.files[1].hunks[0].header);
    assert.notEqual(mapped.details.files[0].hunks[0].id, mapped.details.files[1].hunks[0].id);
    assert.equal(mapped.details.files[0].path, "src/a.ts");
    assert.equal(mapped.details.files[1].path, "src/b.ts");
    assert.deepEqual(mapped.details.files[0].hunks[0].lines, ["-a", "+b"]);
    assert.deepEqual(mapped.details.files[1].hunks[0].lines, ["-c", "+d"]);
    const renamed = hunks([{ filename: "src/renamed.ts", patch: `${header}\n-a\n+b` }]);
    assert.notEqual(renamed[0].id, nodes[0].id);
    const notes = [{ id: nodes[0].id, path: "src/a.ts", header, body: "keep the old name" }];
    assert.deepEqual(reuseNotes(notes, renamed, "head-1", "head-1"), []);
  });

  test("plain Git diff import preserves paths containing spaces across all canvas copies", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "tracecanvas-diff-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const git = (...args) => execFileSync("git", [
      "-c", "core.hooksPath=/dev/null", "-c", "core.quotePath=true",
      "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args,
    ], { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
    git("init", "-q");
    const names = ["delete item.txt", "normal.txt", "receipt copy.txt", "receipt copy.txt "];
    for (const name of names) writeFileSync(join(dir, name), "old\n");
    git("add", "--", ".");
    git("commit", "-qm", "seed");
    for (const name of names.slice(1)) writeFileSync(join(dir, name), "new\n");
    unlinkSync(join(dir, names[0]));
    const diff = git("diff", "--no-color", "--no-ext-diff");
    // Git terminates unquoted paths containing spaces with a tab, which isn't
    // part of the filename. A trailing filename space remains significant.
    assert.ok(diff.includes("+++ b/receipt copy.txt\t\n"));
    assert.ok(diff.includes("+++ b/receipt copy.txt \t\n"));
    assert.ok(diff.includes("--- a/delete item.txt\t\n"));
    const html = readFileSync(join(root, "offline/TraceCanvas.html"), "utf8");
    const inline = html.match(/<script type="module">([\s\S]*?)\n\nconst data = \[/)?.[1];
    assert.ok(inline, "The standalone page embeds its parser before the sample");
    const embeddedModel = await import("data:text/javascript;base64," + Buffer.from(inline).toString("base64"));
    for (const [label, model] of Object.entries({ hostedModel, offlineModel, embeddedModel })) {
      await t.test(label, () => {
        for (const text of [diff, diff.replaceAll("\n", "\r\n")]) {
          const files = model.fromDiff(text);
          const nodes = model.hunks(files);
          assert.deepEqual(files.map((file) => file.filename), names);
          assert.deepEqual(files.map((file) => file.patch), text.split(/^diff --git /m).filter(Boolean));
          assert.deepEqual(nodes.map((node) => node.path), names);
          for (const [index, node] of nodes.entries()) {
            assert.equal(node.complete, true);
            assert.equal(node.id, model.idOf(names[index], node.header));
          }
          assert.deepEqual(model.draft(nodes, "fixture").steps.map((step) => step.label), names);
        }
      });
    }
  });

  test("changed head invalidates old notes and stale reuse is rejected", () => {
    const nodes = hunks(sample.files);
    const notes = [
      {
        id: nodes[2].id,
        path: nodes[2].path,
        header: nodes[2].header,
        body: "old note",
      },
    ];
    assert.equal(reuseNotes(notes, nodes, sample.head, sample.head).length, 1);
    assert.deepEqual(reuseNotes(notes, nodes, "example-contract-review-3", sample.head), []);
    assert.throws(
      () => validate(sample.proposal, nodes, "example-contract-review-3"),
      /Revision mismatch/,
    );
    const stale = { ...sample.proposal, head: "example-contract-review-3" };
    assert.throws(() => validate(stale, nodes, sample.head), /Revision mismatch/);
  });

  test("viewing a review uses no network, posting or test execution", () => {
    const calls = { fetch: 0, post: 0, spawn: 0 };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = () => {
      calls.fetch += 1;
      throw new Error("network");
    };
    try {
      const nodes = hunks(sample.files);
      validate(sample.proposal, nodes, sample.head);
      mapV1(sample.files, sample.proposal, {
        source: "example",
        scope: "tracecanvas-sample",
        base: "unknown",
        head: sample.head,
        summary: sample.proposal.summary,
        gaps: ["No tests run here."],
      });
      const app = readFileSync(join(root, "site/app.mjs"), "utf8");
      const html = readFileSync(join(root, "offline/TraceCanvas.html"), "utf8");
      const model = readFileSync(join(root, "site/model.mjs"), "utf8");
      assert.match(app, /load\(structuredClone\(sample\), 2\)/);
      assert.match(html, /Invented code change|Can the new worker read old events/);
      assert.doesNotMatch(model, /\bfetch\(|bridge\.mjs|gh api|node:child_process/);
      assert.doesNotMatch(readFileSync(join(root, "site/sample.mjs"), "utf8"), /\bfetch\(|execFile|spawn\(/);
      assert.equal(calls.fetch, 0);
      assert.equal(calls.post, 0);
      assert.equal(calls.spawn, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("fixtures stay in this repository and the packaged viewer is not forked here", () => {
    assert.equal(existsSync(join(root, "site/model.mjs")), true);
    assert.equal(existsSync(join(root, "site/app.mjs")), true);
    assert.equal(existsSync(join(root, "offline/TraceCanvas.html")), true);
    assert.equal(existsSync(join(root, "site/bridge.mjs")), false);
    assert.equal(existsSync(join(root, "review.html")), false);
    assert.equal(existsSync(join(root, "assets/review.html")), false);
    const siteFiles = walk(join(root, "site")).map((path) => path.slice(root.length + 1));
    assert.equal(siteFiles.includes("offline/bridge.mjs"), false);
    assert.equal(siteFiles.some((path) => path.endsWith("bridge.mjs")), false);
    const html = readFileSync(join(root, "offline/TraceCanvas.html"), "utf8");
    assert.match(html, /<!doctype html>/i);
    assert.doesNotMatch(html, /node --test/);
  });
});
