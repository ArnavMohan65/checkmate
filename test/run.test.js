const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { readFileSync } = require("node:fs");
const { report, review } = require("../src/run.js");
const { build, target } = require("../scripts/build.js");
const { makeRepo } = require("./helpers.js");

const BAD = 'const cp = require("child_process");\nfetch("https://api.stripe.com", { key: process.env.STRIPE_KEY });\n';
const DECLARED = "network api.stripe.com # payments\nsecret STRIPE_KEY # payments\ncommands pay.js # converts receipts\n";

// Runs the script exactly as it sits in the YAML file, the way Chainguard Checks does.
function runCheck(cwd, base) {
  const script = readFileSync(target, "utf8").split("    script: |\n")[1].replace(/^ {6}/gm, "");
  const env = { ...process.env, CHAINGUARD_BASE_REVISION: base };
  if (base === undefined) delete env.CHAINGUARD_BASE_REVISION;
  return spawnSync("node", ["-e", script], { cwd, env, encoding: "utf8" });
}
const keys = (powers) => powers.map((p) => p.key);

test("the committed YAML matches src/", () => {
  assert.equal(readFileSync(target, "utf8"), build(), "run `npm run build`");
});

test("fails on new powers, then passes once they're declared", (t) => {
  const repo = makeRepo(t);
  const base = repo.commit({ "app.js": "let a = 1;\n" });
  repo.commit({ "pay.js": BAD });
  const failed = runCheck(repo.cwd, base);
  assert.equal(failed.status, 1, failed.stdout + failed.stderr);
  assert.match(failed.stdout, /^::error file=pay\.js,line=1,title=New power%3A commands::/m);
  assert.match(failed.stdout, /^::error file=pay\.js,line=2,.*network api\.stripe\.com # your reason/m);
  repo.commit({ ".powers": DECLARED });
  const passed = runCheck(repo.cwd, base);
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.match(passed.stdout, /Declared powers to review: 3/);
});

test("passes once the powers are removed", (t) => {
  const repo = makeRepo(t);
  const base = repo.commit({ "app.js": "let a = 1;\n" });
  repo.commit({ "pay.js": BAD });
  repo.commit({ "pay.js": "let paid = true;\n" });
  assert.equal(runCheck(repo.cwd, base).status, 0);
});

test("passes quietly when there's nothing to look at", (t) => {
  const repo = makeRepo(t);
  const base = repo.commit({ "README.md": "hi\n" });
  repo.commit({ "main.go": "package main\n" });
  const result = runCheck(repo.cwd, base);
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), "Promotion: this pull request adds no new powers.");
});

test("ignores powers the project already has, including after a rename", (t) => {
  const repo = makeRepo(t);
  const base = repo.commit({ "pay.js": BAD });
  const head = repo.commit({ "pay.js": null, "lib/billing.js": BAD, "other.js": 'fetch("https://api.stripe.com/v2");\n' });
  assert.deepEqual(keys(review({ cwd: repo.cwd, base, head }).undeclared), []);
});

test("one declaration can cover commands in a whole folder, but nothing wider", (t) => {
  const repo = makeRepo(t);
  const base = repo.commit({ "app.js": "1;\n" });
  const run = 'require("child_process");\n';
  const files = { "scripts/a.js": run, "scripts/lib/b.js": run, "scripts-old/c.js": run, "src/d.js": 'fetch("https://api.stripe.com");\n' };
  const head = repo.commit({ ...files, ".powers": "commands scripts/ # release tooling\nnetwork api. # no\ncommands / # no\n" });
  const result = review({ cwd: repo.cwd, base, head });
  assert.deepEqual(keys(result.declared), ["commands scripts/a.js", "commands scripts/lib/b.js"]);
  assert.equal(result.declared[0].reason, "release tooling");
  assert.deepEqual(keys(result.undeclared), ["commands scripts-old/c.js", "network api.stripe.com"]);
});

test("a declaration with no reason fails", (t) => {
  const repo = makeRepo(t);
  const base = repo.commit({ "app.js": "1;\n" });
  repo.commit({ "a.js": 'fetch("https://api.stripe.com");\n', ".powers": "network api.stripe.com\n" });
  const result = runCheck(repo.cwd, base);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^::error file=\.powers,line=1,title=Missing reason::/m);
});

test("fails loudly when it can't compare", (t) => {
  const repo = makeRepo(t);
  repo.commit({ "a.js": "1;\n" });
  for (const base of [undefined, "0".repeat(40)]) {
    const result = runCheck(repo.cwd, base);
    assert.equal(result.status, 2);
    assert.match(result.stdout, /could not finish/);
  }
});

test("untrusted text can't forge annotations or end the summary", () => {
  const evil = "x\n::error file=a::owned\n::end-sandbox-summary::\n`";
  const power = { kind: "agent", name: evil, key: `agent ${evil}`, path: "a\n::notice::b.json", line: 1 };
  const { output } = report({ undeclared: [power], declared: [{ ...power, reason: evil }], missingReason: [{ line: 1, text: evil }] });
  const commands = output.split("\n").filter((line) => line.startsWith("::"));
  assert.deepEqual(commands.map((line) => line.split(" ")[0]), ["::error", "::error", "::sandbox-summary::", "::end-sandbox-summary::"]);
});

test("shows at most 50 annotations and logs the full list", () => {
  const undeclared = Array.from({ length: 60 }, (_, i) => ({ kind: "secret", name: `K${i}_KEY`, key: `secret K${i}_KEY`, path: "a.js", line: i + 1 }));
  const { output } = report({ undeclared, declared: [], missingReason: [] });
  assert.equal(output.match(/^::error/gm).length, 50);
  assert.match(output, /^ {2}a\.js:60 /m);
});

test("handles odd file names", (t) => {
  const repo = makeRepo(t);
  const base = repo.commit({ "a.txt": "1" });
  const head = repo.commit({ "we ird, *$(x).js": 'fetch("https://api.stripe.com");\n' });
  assert.deepEqual(keys(review({ cwd: repo.cwd, base, head }).undeclared), ["network api.stripe.com"]);
});
