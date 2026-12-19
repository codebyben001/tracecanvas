import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { check, hunks } from "./model.mjs";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";

function api(route, body) {
  const flags = body
    ? ["--method", "POST", "--input", "-"]
    : route.includes("?")
      ? ["--paginate", "--slurp"]
      : [];
  const out = execFileSync(
    "gh",
    ["api", "--hostname", "github.com", route, ...flags],
    {
      encoding: "utf8",
      input: body ? JSON.stringify(body) : undefined,
      maxBuffer: 40_000_000,
    },
  );
  const result = JSON.parse(out);
  return flags.includes("--slurp") ? result.flat() : result;
}
export function snapshot(repo, pr, call = api) {
  check(
    /^[A-Za-z0-9][\w-]*\/[\w.-]+$/.test(repo) &&
      ![".", ".."].includes(repo.split("/")[1]) &&
      /^[1-9]\d*$/.test(pr),
    "Use OWNER/REPO and a PR number.",
  );
  const base = "repos/" + repo,
    root = base + "/pulls/" + pr;
  const meta = call(root);
  const files = call(root + "/files?per_page=100").map(
    ({ filename, patch }) => ({ filename, patch }),
  );
  check(
    files.length === meta.changed_files,
    "GitHub returned an incomplete file list.",
  );
  hunks(files);
  function comment(c) {
    return {
      id: c.id,
      author: c.user?.login || "Deleted account",
      body: c.body || "",
      parent: c.in_reply_to_id,
      path: c.path,
      line: c.line,
      side: c.side,
    };
  }
  const threads = call(root + "/comments?per_page=100").map(comment);
  const discussion = call(
    base + "/issues/" + pr + "/comments?per_page=100",
  ).map(comment);
  const reviews = call(root + "/reviews?per_page=100").map((c) => ({
    ...comment(c),
    state: c.state,
    commit: c.commit_id,
  }));
  const [owner, name] = repo.split("/");
  const data = call("graphql", {
    query:
      "query($owner:String!,$name:String!,$pr:Int!){repository(owner:$owner,name:$name){pullRequest(number:$pr){headRefOid baseRefOid reviewDecision}}}",
    variables: { owner, name, pr: Number(pr) },
  });
  const current = data.data.repository.pullRequest;
  check(
    meta.head.sha === current.headRefOid &&
      meta.base.sha === current.baseRefOid,
    "Revision changed. Fetch again.",
  );
  return {
    repo,
    pr,
    head: meta.head.sha,
    base: meta.base.sha,
    title: meta.title,
    decision: current.reviewDecision || "No decision",
    files,
    threads: [...threads, ...discussion, ...reviews],
    example: false,
  };
}
export function prepare(bundle, fresh, index) {
  const note = bundle.notes?.[index];
  check(
    !bundle.example &&
      bundle.repo === fresh.repo &&
      bundle.pr === fresh.pr &&
      bundle.head === fresh.head &&
      bundle.base === fresh.base,
    "Wrong target or stale revision.",
  );
  const anchor = hunks(fresh.files).find((n) => n.id === note?.id);
  check(
    anchor?.complete &&
      typeof note.body === "string" &&
      note.body.trim() &&
      note.body.length <= 4000,
    "Select a valid draft on a complete hunk.",
  );
  const original = hunks(bundle.files).find((n) => n.id === anchor.id);
  check(
    JSON.stringify(original) === JSON.stringify(anchor),
    "Changed diff. Refresh first.",
  );
  const root = "repos/" + fresh.repo + "/pulls/" + fresh.pr + "/comments";
  if (note.parent) {
    check(
      Number.isSafeInteger(note.parent) &&
        fresh.threads.some(
          (t) =>
            t.id === note.parent &&
            !t.parent &&
            t.path === anchor.path &&
            t.side !== "LEFT" &&
            anchor.lines.some((l) => l.line && l.line === t.line),
        ),
      "Missing or outdated thread.",
    );
    return [root + "/" + note.parent + "/replies", { body: note.body }];
  }
  const line = anchor.lines.find((l) => l.s.startsWith("+"))?.line;
  check(line, "No added line to comment on. Review this hunk on GitHub.");
  return [
    root,
    {
      commit_id: fresh.head,
      path: anchor.path,
      side: "RIGHT",
      line,
      body: note.body,
    },
  ];
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [cmd, repo, pr, file, number] = process.argv.slice(2);
  check(
    ["pull", "post"].includes(cmd),
    "Use pull OWNER/REPO PR or post OWNER/REPO PR review.json DRAFT_NUMBER",
  );
  const fresh = snapshot(repo, pr);
  if (cmd === "pull") console.log(JSON.stringify(fresh));
  else {
    check(process.stdin.isTTY, "Posting requires an interactive terminal.");
    const bundle = JSON.parse(readFileSync(file, "utf8"));
    const [url, payload] = prepare(bundle, fresh, Number(number) - 1);
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const target = repo + "#" + pr;
    console.log(
      JSON.stringify({ target, head: fresh.head, url, payload }, null, 2),
    );
    const answer = await prompt.question(
      "Type " + target + " to post this single comment: ",
    );
    prompt.close();
    check(answer === target, "Cancelled.");
    const latest = api("repos/" + repo + "/pulls/" + pr);
    check(
      latest.head.sha === fresh.head && latest.base.sha === fresh.base,
      "PR changed. Refresh first.",
    );
    console.log(api(url, payload).html_url);
  }
}
