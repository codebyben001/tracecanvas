import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const required = [
  "site/tracecanvas.html",
  "site/app.mjs",
  "site/model.mjs",
  "site/sample.mjs",
  "site/style.css",
  "offline/TraceCanvas.html",
  "offline/README.md",
  "offline/model.mjs",
  "offline/bridge.mjs",
  "test/portable-review.test.mjs",
];

for (const file of required) {
  if (!existsSync(file)) {
    console.error(`missing ${file}`);
    process.exit(1);
  }
}

const page = readFileSync("site/tracecanvas.html", "utf8");
if (!page.includes("/tracecanvas-assets/app.mjs") || !page.includes("/tracecanvas-assets/style.css")) {
  console.error("hosted page does not reference the diagram assets");
  process.exit(1);
}

for (const file of ["site/app.mjs", "offline/TraceCanvas.html", "README.md", "offline/README.md"]) {
  if (readFileSync(file, "utf8").includes("TraceCanvas.zip")) {
    console.error(`${file} still points at the zip`);
    process.exit(1);
  }
}

for (const file of ["site/app.mjs", "site/model.mjs", "site/sample.mjs", "offline/model.mjs", "offline/bridge.mjs", "test/portable-review.test.mjs"]) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stderr || `${file} failed syntax check`);
    process.exit(1);
  }
}

const readme = readFileSync("README.md", "utf8");
const offlineReadme = readFileSync("offline/README.md", "utf8");
const normalPath = `${readme}\n${offlineReadme.split("## Existing integrations")[0]}`;

if (!readme.includes("https://codebyben.dev/plugin") || !readme.includes("Review")) {
  console.error("README does not point a new task to Review on the site install page");
  process.exit(1);
}
if (!readme.includes("## Reproduce the example") || !readme.includes("## Existing integrations")) {
  console.error("README is missing Reproduce the example or Existing integrations");
  process.exit(1);
}
if (/v2 is already live|v2 is live/.test(readme) || /npx |npm install|npm i /.test(readme)) {
  console.error("README claims a live v2 release or advertises an unowned package");
  process.exit(1);
}
if (/loading the demo reviews a private PR|the example runs tests|Run the GitHub bridge from/.test(readme)) {
  console.error("README still suggests the demo reviews a private PR or starts the bridge");
  process.exit(1);
}
if (/node bridge\.mjs|GitHub CLI/.test(normalPath)) {
  console.error("bridge startup or credential configuration remains on the normal review path");
  process.exit(1);
}
if (!offlineReadme.includes("## Local handoff") || !offlineReadme.includes("## Existing integrations")) {
  console.error("offline README is missing the local handoff or existing integrations");
  process.exit(1);
}
if (existsSync("site/bridge.mjs") || existsSync("assets/review.html") || existsSync("review.html")) {
  console.error("this repository must not package the bridge into site/ or fork the active viewer");
  process.exit(1);
}

const tests = spawnSync(process.execPath, ["--test", "test/portable-review.test.mjs"], {
  encoding: "utf8",
});
if (tests.status !== 0) {
  console.error(tests.stdout || tests.stderr || "portable review test failed");
  process.exit(1);
}

console.log("tracecanvas check ok");
