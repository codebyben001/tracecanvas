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

for (const file of ["site/app.mjs", "site/model.mjs", "site/sample.mjs", "offline/model.mjs", "offline/bridge.mjs"]) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    console.error(result.stderr || `${file} failed syntax check`);
    process.exit(1);
  }
}

console.log("tracecanvas check ok");
