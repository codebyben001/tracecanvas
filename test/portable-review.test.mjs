import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hunks, idOf, validate } from "../site/model.mjs";
import { sample } from "../site/sample.mjs";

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

function expectedRows(header, lines) {
  const match = header.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
  let oldLine = Number(match[1]);
  let newLine = Number(match[2]);
  return lines.map((line) => {
    if (line.charAt(0) === "+") {
      return { oldNo: "", newNo: String(newLine++), kind: "Addition", text: line };
    }
    if (line.charAt(0) === "-") {
      return { oldNo: String(oldLine++), newNo: "", kind: "Deletion", text: line };
    }
    return {
      oldNo: String(oldLine++),
      newNo: String(newLine++),
      kind: "Context",
      text: line,
    };
  });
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

function siteCandidateRoots() {
  return [
    process.env.CODEBYBEN_SITE_CANDIDATE,
    process.env.SITE_CANDIDATE,
    join(root, ".site-candidate"),
    join(root, "..", "codebyben.dev"),
    "/tmp/site-candidate",
  ].filter(Boolean);
}

function packagedViewer() {
  const relatives = [
    "skills/codebyben/assets/review.html",
    "plugins/codebyben-skills/skills/codebyben/assets/review.html",
    "product/codebyben/assets/review.html",
  ];
  for (const candidate of siteCandidateRoots()) {
    for (const relative of relatives) {
      const path = join(candidate, relative);
      if (existsSync(path)) return { candidate, path };
    }
  }
  throw new Error("Packaged review viewer was not found.");
}

function chromeBinary() {
  const names = [
    process.env.CHROME_PATH,
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
  ].filter(Boolean);
  for (const name of names) {
    if (name.includes("/") && existsSync(name)) return name;
    if (!name.includes("/")) return name;
  }
  throw new Error("Chrome was not found.");
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitFor(fn, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  throw last;
}

async function openPackagedReview(review) {
  const viewer = packagedViewer();
  const dir = mkdtempSync(join(tmpdir(), "tracecanvas-review-"));
  const html = join(dir, "review.html");
  const jsonPath = join(dir, "review.json");
  copyFileSync(viewer.path, html);
  writeFileSync(jsonPath, JSON.stringify(review));
  const port = await freePort();
  const profile = mkdtempSync(join(tmpdir(), "tracecanvas-chrome-"));
  const chrome = spawn(
    chromeBinary(),
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let ws;
  try {
    const pages = await waitFor(async () => {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      if (!Array.isArray(list) || !list.length) throw new Error("chrome starting");
      return list;
    });
    ws = new WebSocket(pages[0].webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve);
      ws.addEventListener("error", reject);
    });
    let nextId = 1;
    const pending = new Map();
    const requests = [];
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(typeof event.data === "string" ? event.data : event.data.toString());
      if (msg.id && pending.has(msg.id)) {
        const waiter = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
        else waiter.resolve(msg.result);
      } else if (msg.method === "Network.requestWillBeSent") {
        requests.push(msg.params.request.url);
      } else if (msg.method === "Page.loadEventFired") {
        pending.get("load")?.resolve();
      }
    });
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    await send("Network.enable");
    await send("Page.enable");
    await send("DOM.enable");
    await send("Runtime.enable");
    const loaded = new Promise((resolve) => pending.set("load", { resolve, reject() {} }));
    await send("Page.navigate", { url: pathToFileURL(html).href });
    await loaded;
    const evaluate = async (expression) => {
      const result = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.text || "evaluate failed");
      }
      return result.result.value;
    };
    assert.equal(await evaluate("document.getElementById('status').textContent"), "Choose review.json");
    const doc = await send("DOM.getDocument", { depth: 1 });
    const picker = await send("DOM.querySelector", {
      nodeId: doc.root.nodeId,
      selector: "#picker",
    });
    await send("DOM.setFileInputFiles", { nodeId: picker.nodeId, files: [jsonPath] });
    await waitFor(async () => {
      const status = await evaluate(
        "document.getElementById('status').textContent + '\\n' + document.getElementById('error').textContent",
      );
      if (!status.startsWith(review.summary)) throw new Error(status);
      return status;
    });
    const snapshot = async () =>
      evaluate(`(() => {
        const rows = [...document.querySelectorAll("#hunk .line")].map((row) => {
          const spans = row.querySelectorAll("span");
          return {
            oldNo: spans[0].textContent,
            newNo: spans[1].textContent,
            kind: spans[2].textContent,
            text: spans[3].textContent,
          };
        });
        return {
          header: document.getElementById("hunk-header").textContent,
          rows,
          files: [...document.querySelectorAll("#files button")].map((button) => button.textContent),
          findings: [...document.querySelectorAll("#findings button")].map((button) => button.textContent),
          error: document.getElementById("error").textContent,
        };
      })()`);
    const clickFile = async (path) => {
      await evaluate(`(() => {
        const button = [...document.querySelectorAll("#files button")].find((entry) =>
          entry.textContent.startsWith(${JSON.stringify(path)} + " "),
        );
        if (!button) throw new Error(${JSON.stringify(path)});
        button.click();
      })()`);
    };
    const clickFinding = async (id) => {
      await evaluate(`(() => {
        const button = [...document.querySelectorAll("#findings button")].find((entry) =>
          entry.textContent.startsWith(${JSON.stringify(id)} + " "),
        );
        if (!button) throw new Error(${JSON.stringify(id)});
        button.click();
      })()`);
    };
    return {
      viewer,
      requests,
      snapshot,
      clickFile,
      clickFinding,
      close() {
        ws.close();
        chrome.kill("SIGKILL");
      },
    };
  } catch (err) {
    ws?.close();
    chrome.kill("SIGKILL");
    throw err;
  }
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

  test("mapped v1 review opens in the packaged viewer with exact anchors and zero network", async () => {
    const mapped = mapV1(sample.files, sample.proposal, {
      source: "example",
      scope: "tracecanvas-sample",
      base: "unknown",
      head: sample.head,
      summary: sample.proposal.summary,
      gaps: ["No tests run here."],
    });
    const { byLegacy, sources, ...review } = mapped;
    const session = await openPackagedReview(review);
    try {
      const html = readFileSync(session.viewer.path, "utf8");
      assert.match(html, /Choose review.json/);
      assert.doesNotMatch(html, /bridge\.mjs/);
      assert.equal(existsSync(join(session.viewer.candidate, "offline/bridge.mjs")), false);
      for (const source of sources) {
        await session.clickFile(source.path);
        const shown = await session.snapshot();
        assert.equal(shown.error, "");
        assert.equal(shown.header, `${source.path} ${source.header}`);
        assert.deepEqual(shown.rows, expectedRows(source.header, source.lines));
      }
      for (const finding of review.details.findings) {
        const file = review.details.files.find((entry) => entry.hunks[0].id === finding.hunk);
        const source = sources.find((entry) => entry.path === file.path);
        await session.clickFinding(finding.id);
        const shown = await session.snapshot();
        assert.equal(shown.header, `${source.path} ${source.header}`);
        assert.deepEqual(shown.rows, expectedRows(source.header, source.lines));
        assert.match(shown.findings.join("\n"), new RegExp(finding.id));
      }
      const http = session.requests.filter((url) => /^https?:/i.test(url));
      assert.deepEqual(http, []);
      assert.equal(byLegacy.size, 6);
    } finally {
      session.close();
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
    const viewer = packagedViewer();
    const packages = [
      join(viewer.candidate, "product/codebyben"),
      join(viewer.candidate, "skills/codebyben"),
      join(viewer.candidate, "plugins/codebyben-skills/skills/codebyben"),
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
  });
});
