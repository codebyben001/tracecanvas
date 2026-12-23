import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { hunks, idOf, validate } from "../site/model.mjs";
import { sample } from "../site/sample.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function prefixed(line) {
  return /^[ +\-\\]/.test(line) ? line : ` ${line}`;
}

function mapLegacy(nodes, proposal) {
  const byLegacy = new Map();
  let next = 1;
  const files = [];
  for (const path of [...new Set(nodes.map((node) => node.path))]) {
    const fileHunks = [];
    for (const node of nodes.filter((entry) => entry.path === path)) {
      assert.equal(node.id, idOf(node.path, node.header));
      const id = `h${next++}`;
      byLegacy.set(node.id, {
        id,
        path: node.path,
        header: node.header,
        lines: node.lines,
      });
      fileHunks.push({
        id,
        header: node.header,
        lines: node.lines.map((line) => prefixed(line.s)),
      });
    }
    files.push({ path, status: " M", hunks: fileHunks });
  }
  const findings = (proposal?.steps ?? []).map((step, index) => {
    const located = byLegacy.get(step.id);
    assert.ok(located, step.id);
    return {
      id: `f${index + 1}`,
      hunk: located.id,
      path: located.path,
      header: located.header,
      claim: step.claim,
      impact: step.impact,
      evidence: (step.evidence ?? []).map((legacyId) => {
        const evidence = byLegacy.get(legacyId);
        assert.ok(evidence, legacyId);
        return { id: evidence.id, path: evidence.path, header: evidence.header };
      }),
    };
  });
  return { files, findings, byLegacy };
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
      const mapped = mapLegacy(nodes, sample.proposal);
      assert.equal(sample.example, true);
      assert.equal(sample.head, "example-contract-review-2");
      assert.equal(nodes.length, 6);
      for (const node of nodes) {
        assert.equal(node.id, idOf(node.path, node.header));
        const located = mapped.byLegacy.get(node.id);
        assert.equal(located.path, node.path);
        assert.equal(located.header, node.header);
        assert.match(located.id, /^h[1-9][0-9]*$/);
        assert.notEqual(located.id, node.id);
        assert.deepEqual(
          located.lines.map((line) => ({ old: line.old, line: line.line, s: line.s })),
          node.lines.map((line) => ({ old: line.old, line: line.line, s: line.s })),
        );
      }
      const guard = mapped.findings.find((finding) => finding.path === "contracts/envelope.ts");
      assert.equal(guard.header, nodes.find((node) => node.path === "contracts/envelope.ts").header);
      assert.equal(
        guard.evidence.some((entry) => entry.path === "tests/contract.test.ts"),
        true,
      );
      assert.equal(validate(sample.proposal, nodes, sample.head), sample.proposal);
      assert.deepEqual(network, []);
    } finally {
      globalThis.fetch = originalFetch;
    }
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
    const nodes = hunks([
      { filename: "src/a.ts", patch: `${header}\n-a\n+b` },
      { filename: "src/b.ts", patch: `${header}\n-c\n+d` },
    ]);
    assert.equal(nodes[0].header, header);
    assert.equal(nodes[1].header, header);
    assert.equal(nodes[0].id, idOf("src/a.ts", header));
    assert.equal(nodes[1].id, idOf("src/b.ts", header));
    assert.notEqual(nodes[0].id, nodes[1].id);
    const mapped = mapLegacy(nodes, null);
    assert.equal(mapped.files[0].hunks[0].header, mapped.files[1].hunks[0].header);
    assert.notEqual(mapped.files[0].hunks[0].id, mapped.files[1].hunks[0].id);
    assert.equal(mapped.files[0].path, "src/a.ts");
    assert.equal(mapped.files[1].path, "src/b.ts");
    const renamed = hunks([{ filename: "src/renamed.ts", patch: `${header}\n-a\n+b` }]);
    assert.notEqual(renamed[0].id, nodes[0].id);
    const notes = [{ id: nodes[0].id, path: "src/a.ts", header, body: "keep the old name" }];
    assert.deepEqual(reuseNotes(notes, renamed, "head-1", "head-1"), []);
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
      mapLegacy(nodes, sample.proposal);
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

  test("fixtures stay in this repository and the site package excludes the bridge", () => {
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
    const candidate = process.env.SITE_CANDIDATE || "/tmp/site-candidate";
    if (existsSync(candidate)) {
      const packages = [
        join(candidate, "product/codebyben"),
        join(candidate, "skills/codebyben"),
        join(candidate, "plugins/codebyben-skills/skills/codebyben"),
      ];
      for (const dir of packages) {
        if (!existsSync(dir)) continue;
        const files = walk(dir);
        assert.equal(
          files.some((path) => path.endsWith("offline/bridge.mjs") || path.endsWith("bridge.mjs")),
          false,
          dir,
        );
      }
    }
  });
});
