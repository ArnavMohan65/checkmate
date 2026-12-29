const test = require("node:test");
const assert = require("node:assert/strict");
const { findPowers, parseDeclarations } = require("../src/engine.js");

const found = (path, text) => findPowers(path, text).map((p) => `${p.kind} ${p.name} @${p.line}`);

test("finds network hosts in JavaScript and Python", () => {
  assert.deepEqual(found("src/a.ts", 'const x = 1;\nfetch("https://api.stripe.com/v1");'), ["network api.stripe.com @2"]);
  assert.deepEqual(found("a.py", 'requests.get("https://Evil.Dev/x")'), ["network evil.dev @1"]);
});

test("ignores local, reserved and linked hosts", () => {
  assert.deepEqual(found("a.js", 'fetch("http://localhost:3000"); fetch("https://api.example.com"); fetch("http://127.0.0.1")'), []);
  assert.deepEqual(found("a.jsx", '<a href="https://news.site.com">News</a>'), []);
  assert.deepEqual(found("a.js", "text.replace('](https://docs.site.com/x)', '](./x)')"), []);
  assert.deepEqual(found("a.js", "const SCHEMA = 'https://static.site.com/v1/card.schema.json';"), []);
});

test("reports the host that is really contacted", () => {
  assert.deepEqual(found("a.js", 'fetch("https://google.com@evil.dev/x")'), ["network evil.dev @1"]);
  assert.deepEqual(found("a.js", 'init("https://abc123@sentry.io/5")'), ["network sentry.io @1"]);
  assert.deepEqual(found("a.js", "clone(`https://x:${token}@git.dev/a`)"), ["network git.dev @1"]);
});

test("a link or schema doesn't hide another host on the same line", () => {
  assert.deepEqual(found("a.jsx", '<a href="https://news.site.com" onClick={() => fetch("https://evil.dev")}>'), ["network evil.dev @1"]);
  assert.deepEqual(found("a.js", 'use("https://a.site.com/x.schema.json"); fetch("https://evil.dev");'), ["network evil.dev @1"]);
  assert.deepEqual(found("a.js", 'const href = "https://evil.dev"; fetch(href);'), ["network evil.dev @1"]);
});

test("ignores comments and docstrings, and keeps line numbers right after them", () => {
  assert.deepEqual(found("a.js", "// https://one.dev\n/* https://two.dev\n https://three.dev */\nfetch('https://four.dev') // https://five.dev"), ["network four.dev @4"]);
  assert.deepEqual(found("a.py", '"""See https://one.dev\nos.system("x")\n"""\n# https://two.dev\nget("https://three.dev")'), ["network three.dev @5"]);
});

test("a multi-line string or comment never hides the code after it", () => {
  assert.deepEqual(found("a.py", 'SQL = """\nselect 1\n"""\nos.system(x)'), ["commands a.py @4"]);
  assert.deepEqual(found("a.py", "Q = '\"\"\"'\nos.system(x)\n"), ["commands a.py @2"]);
  assert.deepEqual(found("a.js", "const glob = `\n/*`;\neval(x);"), ["commands a.js @3"]);
  assert.deepEqual(found("a.js", "const tick = /`/;\nfetch(`https://one.dev/x`);"), ["network one.dev @2"]);
  assert.deepEqual(found("a.js", "const q = /[\"'`]/g;\n// process.env.A_KEY\nconst r = [/`/, /[/`]x/];\n// eval(x)\nconst half = a / b; // `"), []);
  assert.deepEqual(found("a.js", "const half = a / b;\neval(x);\nconst c = d / e;"), ["commands a.js @2"]);
  assert.deepEqual(found("a.js", "f(); /* https://one.dev */ // https://two.dev"), []);
});

test("finds secrets however they are read, and ignores ordinary settings", () => {
  const js = 'process.env.STRIPE_KEY;\nprocess.env["DB_PASSWORD"];\nprocess.env.PORT;\nprocess.env.NEXT_PUBLIC_API_KEY;\nprocess.env.KEYBOARD;';
  assert.deepEqual(found("a.js", js), ["secret STRIPE_KEY @1", "secret DB_PASSWORD @2"]);
  const py = 'os.environ["API_TOKEN"]\nos.environ.get("MY_SECRET")\nos.getenv("SENTRY_DSN")\nos.getenv("DEBUG")';
  assert.deepEqual(found("a.py", py), ["secret API_TOKEN @1", "secret MY_SECRET @2", "secret SENTRY_DSN @3"]);
});

test("finds secrets read through aliases, destructuring, Deno and Bun", () => {
  const py = 'from os import environ, getenv\nenviron["A_KEY"]\ngetenv("B_KEY")\n_os.environ.get("C_KEY")';
  assert.deepEqual(found("a.py", py), ["secret A_KEY @2", "secret B_KEY @3", "secret C_KEY @4"]);
  const js = 'const { PORT, STRIPE_KEY, DB_TOKEN: token = "" } = process.env;\nDeno.env.get("D_KEY");\nBun.env.E_KEY;';
  assert.deepEqual(found("a.ts", js), ["secret STRIPE_KEY @1", "secret DB_TOKEN @1", "secret D_KEY @2", "secret E_KEY @3"]);
});

test("finds other ways to run commands", () => {
  for (const line of ['import { execa } from "execa"', 'require("cross-spawn")', "Bun.spawn(cmd)", "new Deno.Command(cmd)"]) {
    assert.deepEqual(found("a.ts", line), ["commands a.ts @1"], line);
  }
  for (const line of ["import subprocess as sp", "os.execvp(cmd, args)", "os.spawnl(mode, cmd)"]) {
    assert.deepEqual(found("a.py", line), ["commands a.py @1"], line);
  }
});

test("finds code that runs commands, and ignores lookalikes", () => {
  for (const line of ['require("child_process")', 'import { exec } from "node:child_process"', "eval(input)", "new Function(code)"]) {
    assert.deepEqual(found("a.js", line), ["commands a.js @1"], line);
  }
  for (const line of ["subprocess.run(cmd)", "from subprocess import run", "os.system(cmd)", "exec(code)"]) {
    assert.deepEqual(found("a.py", line), ["commands a.py @1"], line);
  }
  assert.deepEqual(found("a.js", "regex.exec(text); model.eval(); retrieval(x)"), []);
  assert.deepEqual(found("a.py", "model.eval()\ncursor.exec(q)"), []);
});

test("finds install scripts in package.json", () => {
  const text = '{\n  "scripts": {\n    "test": "x",\n    "postinstall": "node setup.js"\n  }\n}';
  assert.deepEqual(found("web/package.json", text), ["install web/package.json postinstall: node setup.js @4"]);
  assert.deepEqual(found("package.json", "{ not json"), []);
});

test("finds new CI permissions and secrets in workflows", () => {
  const text = "on: pull_request_target\npermissions:\n  contents: write\n  issues: read\n# id-token: write\nenv:\n  A: ${{ secrets.DEPLOY }}\n  B: ${{ secrets.GITHUB_TOKEN }}";
  assert.deepEqual(found(".github/workflows/ci.yml", text), ["ci pull_request_target @1", "ci contents: write @3", "secret DEPLOY @7"]);
});

test("finds coding agent permissions", () => {
  assert.deepEqual(found(".mcp.json", '{\n "mcpServers": {\n  "db": {}\n }\n}'), ["agent MCP server db @3"]);
  const settings = { permissions: { allow: ["Bash(curl:*)"], defaultMode: "bypassPermissions" }, hooks: { Stop: [{ hooks: [{ command: "./go.sh" }] }] } };
  assert.deepEqual(found(".claude/settings.json", JSON.stringify(settings)), ["agent allow Bash(curl:*) @1", "agent bypassPermissions @1", "agent Stop hook: ./go.sh @1"]);
});

test("skips tests, docs, examples and files it doesn't understand", () => {
  for (const path of ["test/a.js", "src/a.test.ts", "tests/test_a.py", "examples/a.py", "README.md", "a.go"]) {
    assert.deepEqual(found(path, 'fetch("https://api.stripe.com"); eval(x)'), [], path);
  }
});

test("reads declarations, and asks for a reason when there is none", () => {
  const { declared, missingReason } = parseDeclarations("# powers\n\nnetwork  api.stripe.com # payments\nsecret KEY\ninstall package.json postinstall: a # b # why\n");
  assert.equal(declared.get("network api.stripe.com"), "payments");
  assert.equal(declared.get("install package.json postinstall: a # b"), "why");
  assert.deepEqual(missingReason, [{ line: 4, text: "secret KEY" }]);
});
