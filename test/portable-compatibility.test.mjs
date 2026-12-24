import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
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
import { idOf } from "../site/model.mjs";
import { sample } from "../site/sample.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pin = readFileSync(join(root, "site-candidate.sha"), "utf8").trim();
const zipSha256 = "154b9bb9ab37d94b66c1488038378c72379a49dafbb0ad79950c556a98408d1b";
const zipBytes = 108200;
const viewerSha256 = "4a86ab33ca09b64472a15345986e12fea50816b44a30004f796100e847d0ab6b";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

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

function walk(dir, hits = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, hits);
    else hits.push(path);
  }
  return hits;
}

function siteCandidate() {
  const candidate = process.env.CODEBYBEN_SITE_CANDIDATE;
  assert.ok(candidate, "CODEBYBEN_SITE_CANDIDATE must name the pinned site checkout");
  assert.equal(existsSync(candidate), true, candidate);
  const head = spawnSync("git", ["-C", candidate, "rev-parse", "HEAD"], { encoding: "utf8" });
  assert.equal(head.status, 0, head.stderr || "site candidate is not a Git checkout");
  assert.equal(head.stdout.trim(), pin);
  const dirty = spawnSync("git", ["-C", candidate, "status", "--porcelain", "--untracked-files=no"], {
    encoding: "utf8",
  });
  assert.equal(dirty.status, 0, dirty.stderr || "could not read site checkout status");
  assert.equal(dirty.stdout.trim(), "", "pinned site checkout has dirty tracked files");
  return candidate;
}

function skillRoots(candidate) {
  return [
    join(candidate, "product/codebyben"),
    join(candidate, "skills/codebyben"),
    join(candidate, "plugins/codebyben-skills/skills/codebyben"),
    join(candidate, "catalog/public/skills/codebyben"),
  ];
}

function packagedViewer(candidate) {
  const path = join(candidate, "product/codebyben/assets/review.html");
  assert.equal(existsSync(path), true, path);
  const bytes = readFileSync(path);
  assert.equal(sha256(bytes), viewerSha256, path);
  return { candidate, path, bytes };
}

function stageVerifiedViewer(viewer) {
  const dir = mkdtempSync(join(tmpdir(), "tracecanvas-review-"));
  const html = join(dir, "review.html");
  writeFileSync(html, viewer.bytes);
  return { dir, html };
}

function which(name) {
  if (name.includes("/")) return existsSync(name) ? name : null;
  for (const dir of (process.env.PATH || "").split(":")) {
    if (!dir) continue;
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function chromeBinary() {
  const names = [
    process.env.CHROME_PATH,
    "chromium",
    "chromium-browser",
    "google-chrome",
    "google-chrome-stable",
  ].filter(Boolean);
  for (const name of names) {
    const found = which(name);
    if (found) return found;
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

async function openPackagedReview(review, { expectError } = {}) {
  const viewer = packagedViewer(siteCandidate());
  const staged = stageVerifiedViewer(viewer);
  const dir = staged.dir;
  const html = staged.html;
  const jsonPath = join(dir, "review.json");
  writeFileSync(jsonPath, JSON.stringify(review));
  const port = await freePort();
  const profile = mkdtempSync(join(tmpdir(), "tracecanvas-chrome-"));
  const chrome = spawn(
    chromeBinary(),
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let chromeErr = "";
  chrome.stderr.on("data", (chunk) => {
    chromeErr += chunk.toString();
  });
  let ws;
  try {
    const pages = await waitFor(async () => {
      if (chrome.exitCode !== null) {
        throw new Error(chromeErr || `chrome exited ${chrome.exitCode}`);
      }
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      if (!Array.isArray(list) || !list.length) throw new Error("chrome starting");
      return list;
    }, 45000);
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
      if (expectError) {
        if (!status.includes(expectError)) throw new Error(status);
        return status;
      }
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

describe("portable review compatibility against the pinned released site", () => {
  test("pinned checkout matches package, manifest, viewer and archive bytes", () => {
    const candidate = siteCandidate();
    const roots = skillRoots(candidate);
    const baseline = walk(roots[0])
      .map((path) => path.slice(roots[0].length + 1))
      .sort();
    assert.equal(baseline.includes("assets/review.html"), true);
    assert.equal(baseline.includes("SKILL.md"), true);
    for (const dir of roots) {
      const files = walk(dir)
        .map((path) => path.slice(dir.length + 1))
        .sort();
      assert.deepEqual(files, baseline, dir);
      for (const relative of baseline) {
        assert.equal(
          sha256(readFileSync(join(dir, relative))),
          sha256(readFileSync(join(roots[0], relative))),
          `${dir}/${relative}`,
        );
      }
      assert.equal(
        files.some((path) => path.endsWith("offline/bridge.mjs") || path.endsWith("bridge.mjs")),
        false,
        dir,
      );
    }
    const viewer = readFileSync(join(roots[0], "assets/review.html"));
    assert.equal(sha256(viewer), viewerSha256);
    const zipPath = join(candidate, "catalog/public/codebyben.zip");
    const zip = readFileSync(zipPath);
    assert.equal(zip.length, zipBytes);
    assert.equal(sha256(zip), zipSha256);
    const extracted = spawnSync("unzip", ["-p", zipPath, "codebyben/assets/review.html"], {
      encoding: null,
      maxBuffer: 2_000_000,
    });
    assert.equal(extracted.status, 0, extracted.stderr?.toString() || "unzip failed");
    assert.equal(sha256(extracted.stdout), viewerSha256);
    assert.equal(Buffer.compare(extracted.stdout, viewer), 0);
    for (const relative of [
      "plugins/codebyben-skills/plugin.json",
      "plugins/codebyben-skills/.claude-plugin/plugin.json",
      "plugins/codebyben-skills/.codex-plugin/plugin.json",
    ]) {
      const manifest = JSON.parse(readFileSync(join(candidate, relative), "utf8"));
      assert.equal(manifest.name, "codebyben-skills", relative);
      assert.equal(manifest.version, "2.0.0", relative);
    }
    const marketplace = JSON.parse(readFileSync(join(candidate, ".claude-plugin/marketplace.json"), "utf8"));
    assert.equal(marketplace.plugins[0].name, "codebyben-skills");
    assert.equal(marketplace.plugins[0].version, "2.0.0");
    assert.equal(existsSync(join(candidate, "offline/bridge.mjs")), false);
  });

  test("dirty pinned checkout is rejected before any browser launch", () => {
    const source = siteCandidate();
    const dirtyRoot = mkdtempSync(join(tmpdir(), "tracecanvas-dirty-site-"));
    const cloned = spawnSync("git", ["clone", "--local", source, dirtyRoot], { encoding: "utf8" });
    assert.equal(cloned.status, 0, cloned.stderr || "could not clone the pinned site checkout");
    const viewerPath = join(dirtyRoot, "product/codebyben/assets/review.html");
    const original = readFileSync(viewerPath);
    writeFileSync(viewerPath, Buffer.concat([original, Buffer.from("\n<!-- dirty-hold -->\n")]));
    const hidden = spawnSync(
      "git",
      ["-C", dirtyRoot, "update-index", "--assume-unchanged", "product/codebyben/assets/review.html"],
      { encoding: "utf8" },
    );
    assert.equal(hidden.status, 0, hidden.stderr || "could not hide the dirty viewer from git status");
    assert.equal(
      spawnSync("git", ["-C", dirtyRoot, "status", "--porcelain", "--untracked-files=no"], {
        encoding: "utf8",
      }).stdout.trim(),
      "",
    );
    assert.equal(spawnSync("git", ["-C", dirtyRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim(), pin);
    assert.notEqual(sha256(readFileSync(viewerPath)), viewerSha256);
    const markerDir = mkdtempSync(join(tmpdir(), "tracecanvas-browser-marker-"));
    const marker = join(markerDir, "spawned");
    const wrapper = join(markerDir, "chromium");
    writeFileSync(wrapper, `#!/bin/sh\nprintf spawned > '${marker.replaceAll("'", "'\\''")}'\nexit 1\n`, {
      mode: 0o755,
    });
    const childEnv = {
      ...process.env,
      CODEBYBEN_SITE_CANDIDATE: dirtyRoot,
      PATH: `${markerDir}:${process.env.PATH || ""}`,
      CHROME_PATH: wrapper,
    };
    delete childEnv.NODE_TEST_CONTEXT;
    const filtered = spawnSync(
      process.execPath,
      ["--test", "--test-name-pattern=mapped v1 review opens", "test/portable-compatibility.test.mjs"],
      {
        cwd: root,
        encoding: "utf8",
        env: childEnv,
      },
    );
    assert.notEqual(filtered.status, 0, filtered.stdout || filtered.stderr);
    assert.equal(existsSync(marker), false);
    assert.match(
      `${filtered.stdout}\n${filtered.stderr}`,
      /4a86ab33ca09b64472a15345986e12fea50816b44a30004f796100e847d0ab6b/,
    );
    assert.equal(Buffer.compare(original, readFileSync(join(source, "product/codebyben/assets/review.html"))), 0);
  });

  test("staged viewer keeps verified bytes after an intervening source edit", () => {
    const source = siteCandidate();
    const raceRoot = mkdtempSync(join(tmpdir(), "tracecanvas-race-site-"));
    const cloned = spawnSync("git", ["clone", "--local", source, raceRoot], { encoding: "utf8" });
    assert.equal(cloned.status, 0, cloned.stderr || "could not clone the pinned site checkout");
    const previous = process.env.CODEBYBEN_SITE_CANDIDATE;
    process.env.CODEBYBEN_SITE_CANDIDATE = raceRoot;
    try {
      const viewer = packagedViewer(siteCandidate());
      const verified = Buffer.from(viewer.bytes);
      writeFileSync(viewer.path, Buffer.concat([verified, Buffer.from("\n<!-- race-hold -->\n")]));
      assert.notEqual(sha256(readFileSync(viewer.path)), viewerSha256);
      const staged = stageVerifiedViewer(viewer);
      const stagedBytes = readFileSync(staged.html);
      assert.equal(sha256(stagedBytes), viewerSha256);
      assert.equal(Buffer.compare(stagedBytes, verified), 0);
      assert.doesNotMatch(stagedBytes.toString("utf8"), /race-hold/);
    } finally {
      if (previous === undefined) delete process.env.CODEBYBEN_SITE_CANDIDATE;
      else process.env.CODEBYBEN_SITE_CANDIDATE = previous;
    }
    assert.notEqual(
      sha256(readFileSync(join(raceRoot, "product/codebyben/assets/review.html"))),
      sha256(readFileSync(join(source, "product/codebyben/assets/review.html"))),
    );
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

  test("legacy TraceCanvas export is rejected as an unknown schema", async () => {
    const legacy = {
      head: sample.head,
      files: sample.files,
      title: sample.title,
      example: sample.example,
      proposal: sample.proposal,
    };
    const session = await openPackagedReview(legacy, { expectError: "Unknown schema." });
    try {
      const shown = await session.snapshot();
      assert.equal(shown.error, "Unknown schema.");
      const http = session.requests.filter((url) => /^https?:/i.test(url));
      assert.deepEqual(http, []);
    } finally {
      session.close();
    }
  });
});
