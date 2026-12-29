// Finds the "powers" a file gives a project: hosts it contacts, secrets it reads,
// commands it runs, code that runs on install, and CI or agent permissions.
//
// This file only looks at text. It never touches git, the network or the disk, so the
// Check and the web page can share it.

const CODE = /\.(?:[cm]?[jt]sx?|py)$/;
const PYTHON = /\.py$/;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const MCP_CONFIG = /(?:^|\/)(?:\.mcp|mcp)\.json$/;
const CLAUDE_SETTINGS = /(?:^|\/)\.claude\/settings\.json$/;
const PACKAGE_JSON = /(?:^|\/)package\.json$/;

// Code in these places doesn't ship, so it can't give the project new powers.
const NOT_SHIPPED =
  /(?:^|\/)(?:tests?|__tests__|__mocks__|specs?|e2e|fixtures?|testdata|examples?|docs?|docs_src|benchmarks?|node_modules|vendor|dist)\/|(?:^|\/)(?:test_[^/]*|conftest)\.py$|_test\.py$|[.-](?:test|spec|stories)\.[^/]+$|\.min\.js$|\.d\.ts$/i;

// Reserved, local and namespace hosts. Naming one of these never contacts a real service.
const HARMLESS_HOST =
  /^(?:localhost|[\d.]+|(?:.*\.)?example\.(?:com|org|net)|.*\.(?:example|test|invalid|local|localhost|internal)|(?:www\.)?w3\.org|json-schema\.org|schemas?\..*)$/;

const SECRET_NAME = /(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|CREDENTIALS?|DSN)(?:_|$)/;
// Frameworks put variables with these prefixes in public browser code, so they aren't secrets.
const PUBLIC_NAME = /^(?:NEXT_PUBLIC|VITE|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC|PUBLIC)_/;

const ENV_READS = [
  /\bprocess\.env\.([A-Za-z_]\w*)/g,
  /\bprocess\.env\[\s*["'`]([A-Za-z_]\w*)["'`]\s*\]/g,
  /\bimport\.meta\.env\.([A-Za-z_]\w*)/g,
  /\bBun\.env\.([A-Za-z_]\w*)/g,
  /\bDeno\.env\.get\(\s*["'`]([A-Za-z_]\w*)["'`]/g,
  /\benviron\[\s*["']([A-Za-z_]\w*)["']\s*\]/g,
  /\b(?:environ\.get|getenv)\(\s*["']([A-Za-z_]\w*)["']/g,
];
// const { STRIPE_KEY, DB_TOKEN: token } = process.env
const ENV_DESTRUCTURE = /\{([^{}]*)\}\s*=\s*(?:process|Bun|import\.meta)\.env\b(?!\.)/g;

const JS_COMMANDS =
  /(?:\brequire\(\s*|\bfrom\s+|\bimport\s*\(?\s*)["'](?:(?:node:)?child_process|execa|cross-spawn|shelljs|node-pty|zx)["']|\bBun\.spawn(?:Sync)?\(|\bDeno\.Command\(|(?<![.\w$])eval\(|\bnew Function\(/;
const PY_COMMANDS =
  /\bsubprocess\.(?:run|Popen|call|check_call|check_output|getoutput)\b|\b(?:from|import)\s+subprocess\b|\bos\.(?:system|popen|exec[lv]p?e?|spawn[lv]p?e?|posix_spawnp?)\(|\basyncio\.create_subprocess_(?:exec|shell)\(|(?<![.\w])(?:eval|exec)\((?!\))/;

const KINDS = {
  network: "can contact a new host",
  secret: "reads a new secret",
  commands: "can now run commands",
  install: "runs code when someone installs the package",
  ci: "gives CI new permissions",
  agent: "gives coding agents new permissions",
};

function isScanned(path) {
  if (WORKFLOW.test(path) || MCP_CONFIG.test(path) || CLAUDE_SETTINGS.test(path)) return true;
  if (NOT_SHIPPED.test(path)) return false;
  return PACKAGE_JSON.test(path) || CODE.test(path);
}

// Returns [{ kind, name, line }]. `name` identifies the power, so the same power found in
// two versions of a file has the same kind and name.
function findPowers(path, text) {
  if (!isScanned(path)) return [];
  if (WORKFLOW.test(path)) return findInWorkflow(text);
  if (MCP_CONFIG.test(path)) return findInMcpConfig(path, text);
  if (CLAUDE_SETTINGS.test(path)) return findInClaudeSettings(text);
  if (PACKAGE_JSON.test(path)) return findInPackageJson(path, text);
  return findInCode(path, text);
}

function findInCode(path, text) {
  const found = [];
  const commands = PYTHON.test(path) ? PY_COMMANDS : JS_COMMANDS;
  codeLines(path, text).forEach((code, index) => {
    const line = index + 1;
    for (const { host, before, rest } of urls(code)) {
      // Links in markup send a person somewhere, and a schema address is only a name. Neither
      // makes the program contact the host.
      if (/(?:\bhref(?:=\{?|:\s*)|\bxmlns(?::\w+)?=)["'`]$|\]\($/.test(before) || /schema\.json$/.test(rest)) continue;
      if (!HARMLESS_HOST.test(host)) found.push({ kind: "network", name: host, line });
    }
    for (const name of envNames(code)) {
      if (SECRET_NAME.test(name.toUpperCase()) && !PUBLIC_NAME.test(name)) found.push({ kind: "secret", name, line });
    }
    if (commands.test(code)) found.push({ kind: "commands", name: path, line });
  });
  return unique(found);
}

// In https://google.com@evil.dev, the part before the @ is a user name and the host is evil.dev.
function urls(code) {
  const pattern = /\b(?:https?|wss?):\/\/(?:[^\s"'`/?#]*@)?([a-z0-9][a-z0-9.-]*\.[a-z0-9-]+)([^\s"'`]*)/gi;
  return [...code.matchAll(pattern)].map((match) => ({
    host: match[1].toLowerCase(),
    before: code.slice(0, match.index),
    rest: match[2],
  }));
}

function envNames(code) {
  const names = ENV_READS.flatMap((pattern) => [...code.matchAll(pattern)].map((match) => match[1]));
  for (const [, list] of code.matchAll(ENV_DESTRUCTURE)) {
    for (const entry of list.split(",")) {
      const name = /^\s*([A-Za-z_]\w*)/.exec(entry);
      if (name) names.push(name[1]);
    }
  }
  return names;
}

// Each pattern matches a whole comment or a whole string. Matching strings too is what stops a
// comment marker inside a string from hiding the code after it.
const PY_TOKENS = /#[^\n]*|("""|''')(?:\\[\s\S]|(?!\1)[\s\S])*\1|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g;
// A slash starts a regular expression only where a value can start, such as after = or (.
const JS_TOKENS = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(?<=(?:^|[=(,:[!&|?{};\n]|\breturn)\s*)\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/g;

// Blanks out comments and Python docstrings, and keeps the line numbers the same.
function codeLines(path, text) {
  const blank = (token) => token.replace(/[^\n]/g, " ");
  const code = PYTHON.test(path)
    ? text.replace(PY_TOKENS, (token, triple, offset) => {
        const startsLine = /(?:^|\n)[ \t]*[rRuUbB]?$/.test(text.slice(Math.max(0, offset - 200), offset));
        return token[0] === "#" || (triple && startsLine) ? blank(token) : token;
      })
    : text.replace(JS_TOKENS, (token) => (/^\/[/*]/.test(token) ? blank(token) : token));
  return code.split("\n");
}

function findInPackageJson(path, text) {
  const scripts = parseJson(text)?.scripts;
  return ["preinstall", "install", "postinstall"]
    .filter((hook) => typeof scripts?.[hook] === "string")
    .map((hook) => ({ kind: "install", name: `${path} ${hook}: ${scripts[hook]}`, line: lineOf(text, `"${hook}"`) }));
}

function findInWorkflow(text) {
  const found = [];
  text.split("\n").forEach((raw, index) => {
    const code = raw.replace(/(?:^|\s)#.*$/, "");
    const line = index + 1;
    if (/\bpull_request_target\b/.test(code)) found.push({ kind: "ci", name: "pull_request_target", line });
    if (/^\s*permissions:\s*write-all\b/.test(code)) found.push({ kind: "ci", name: "write-all", line });
    const scope = /^\s*([a-z-]+):\s*["']?write["']?\s*$/.exec(code);
    if (scope) found.push({ kind: "ci", name: `${scope[1]}: write`, line });
    for (const [, name] of code.matchAll(/\bsecrets\.([A-Za-z_]\w*)/g)) {
      if (name !== "GITHUB_TOKEN") found.push({ kind: "secret", name, line });
    }
  });
  return unique(found);
}

function findInMcpConfig(path, text) {
  const config = parseJson(text);
  return Object.keys(config?.mcpServers ?? config?.servers ?? {}).map((server) => ({
    kind: "agent",
    name: `MCP server ${server}`,
    line: lineOf(text, JSON.stringify(server)),
  }));
}

function findInClaudeSettings(text) {
  const settings = parseJson(text);
  const found = [];
  const add = (name, needle) => found.push({ kind: "agent", name, line: lineOf(text, JSON.stringify(needle)) });
  for (const rule of asList(settings?.permissions?.allow)) add(`allow ${rule}`, rule);
  if (settings?.permissions?.defaultMode === "bypassPermissions") add("bypassPermissions", "bypassPermissions");
  if (settings?.enableAllProjectMcpServers === true) add("enable all MCP servers", "enableAllProjectMcpServers");
  for (const event of Object.keys(settings?.hooks ?? {})) {
    for (const group of asList(settings.hooks[event])) {
      for (const hook of asList(group?.hooks)) {
        if (typeof hook?.command === "string") add(`${event} hook: ${hook.command}`, hook.command);
      }
    }
  }
  return found;
}

// Broken JSON gives nobody new powers, because the tool that reads it fails first.
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

function lineOf(text, needle) {
  const index = text.indexOf(needle);
  return index === -1 ? 1 : text.slice(0, index).split("\n").length;
}

function keyOf(power) {
  return `${power.kind} ${power.name}`.replace(/\s+/g, " ").trim();
}

function unique(powers) {
  const seen = new Set();
  return powers.filter((power) => !seen.has(keyOf(power)) && seen.add(keyOf(power)));
}

// Reads the .powers file. Each line is `KIND NAME # reason`, and the reason is required.
function parseDeclarations(text) {
  const declared = new Map();
  const missingReason = [];
  text.split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    // Split at the last " # ", because a command can contain one too.
    const at = line.lastIndexOf(" # ");
    const reason = at === -1 ? "" : line.slice(at + 3).trim();
    if (reason) declared.set(line.slice(0, at).replace(/\s+/g, " ").trim(), reason);
    else missingReason.push({ line: index + 1, text: line });
  });
  return { declared, missingReason };
}

// Returns the declared reason for a power, or undefined. `commands scripts/` covers every file
// under scripts/, so a folder of build scripts needs one line. Other kinds must match exactly.
function reasonFor(declared, power) {
  if (declared.has(keyOf(power))) return declared.get(keyOf(power));
  if (power.kind !== "commands") return undefined;
  const folder = [...declared.keys()].find((key) => key.endsWith("/") && keyOf(power).startsWith(key));
  return declared.get(folder);
}

module.exports = { KINDS, findPowers, isScanned, keyOf, parseDeclarations, reasonFor };
