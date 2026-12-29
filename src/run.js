// Compares a pull request with its base branch and reports the powers it adds.
const { execFileSync, spawnSync } = require("node:child_process");
const engine = require("./engine.js");

const POWERS_FILE = ".powers";
const MAX_ANNOTATIONS = 50;

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

// Lists changed files as { path, basePath }. basePath is null for a new file.
function changedFiles(cwd, base, head) {
  const fields = git(cwd, ["diff", "--name-status", "-z", "-M", base, head]).split("\0");
  const files = [];
  for (let i = 0; fields[i]; ) {
    const status = fields[i][0];
    if (status === "R" || status === "C") {
      files.push({ path: fields[i + 2], basePath: fields[i + 1] });
      i += 3;
    } else {
      if (status !== "D") files.push({ path: fields[i + 1], basePath: status === "A" ? null : fields[i + 1] });
      i += 2;
    }
  }
  return files;
}

function fileExists(cwd, revision, path) {
  return git(cwd, ["ls-tree", "-z", "--name-only", revision, "--", `:(literal)${path}`]) !== "";
}

// A host or secret that the base branch already uses somewhere isn't a new power.
function usedInBase(cwd, base, name) {
  const args = ["grep", "-qwF", "-e", name, base, "--", ".", ":(exclude)*.md", ":(exclude)*.rst"];
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status === 0) return true;
  if (result.status === 1) return false;
  throw new Error(`git grep failed: ${result.stderr || result.error}`);
}

function review({ cwd, base, head }) {
  const added = new Map();
  for (const { path, basePath } of changedFiles(cwd, base, head)) {
    if (!engine.isScanned(path)) continue;
    const powers = engine.findPowers(path, git(cwd, ["show", `${head}:${path}`]));
    if (powers.length === 0) continue;
    const before = basePath ? engine.findPowers(basePath, git(cwd, ["show", `${base}:${basePath}`])) : [];
    // A moved file keeps its powers, even though the ones named after its path look new.
    const known = new Set(before.map((power) => engine.keyOf(power).replaceAll(basePath, path)));
    for (const power of powers) {
      const key = engine.keyOf(power);
      if (known.has(key) || added.has(key)) continue;
      if (["network", "secret"].includes(power.kind) && usedInBase(cwd, base, power.name)) continue;
      added.set(key, { ...power, path, key });
    }
  }
  const text = fileExists(cwd, head, POWERS_FILE) ? git(cwd, ["show", `${head}:${POWERS_FILE}`]) : "";
  const { declared, missingReason } = engine.parseDeclarations(text);
  const all = [...added.values()];
  return {
    undeclared: all.filter((power) => !declared.has(power.key)),
    declared: all.filter((power) => declared.has(power.key)).map((power) => ({ ...power, reason: declared.get(power.key) })),
    missingReason,
  };
}

// Text from the pull request is untrusted. These stop it from starting a new line, which is
// the only way to forge an annotation or end the summary early.
const oneLine = (text) => String(text).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ");
const message = (text) => oneLine(text).replace(/%/g, "%25");
const property = (text) => message(text).replace(/:/g, "%3A").replace(/,/g, "%2C");
const code = (text) => "`" + oneLine(text).replace(/`/g, "'").slice(0, 200) + "`";

function report({ undeclared, declared, missingReason }) {
  const problems = [
    ...undeclared.map((power) => ({
      path: power.path,
      line: power.line,
      title: `New power: ${power.kind}`,
      text: `This change ${engine.KINDS[power.kind]}: ${power.name}. If you don't need it, remove it. If you do, add this line to ${POWERS_FILE} and say why: ${power.key} # your reason`,
    })),
    ...missingReason.map((entry) => ({
      path: POWERS_FILE,
      line: entry.line,
      title: "Missing reason",
      text: `Say why the project needs this power: ${entry.text} # your reason`,
    })),
  ];
  const out = [];
  if (problems.length > MAX_ANNOTATIONS) {
    out.push(`All ${problems.length} problems:`);
    for (const p of problems) out.push(oneLine(`  ${p.path}:${p.line} ${p.text}`));
  }
  for (const p of problems.slice(0, MAX_ANNOTATIONS)) {
    out.push(`::error file=${property(p.path)},line=${p.line},title=${property(p.title)}::${message(p.text)}`);
  }
  if (problems.length === 0 && declared.length === 0) {
    out.push("Promotion: this pull request adds no new powers.");
    return { output: out.join("\n"), failed: false };
  }
  out.push("::sandbox-summary::");
  if (undeclared.length > 0) {
    out.push(`### This pull request adds ${undeclared.length} undeclared power(s)`, "");
    for (const p of undeclared.slice(0, MAX_ANNOTATIONS)) out.push(`- ${code(`${p.path}:${p.line}`)} ${engine.KINDS[p.kind]}: ${code(p.name)}`);
    if (undeclared.length > MAX_ANNOTATIONS) out.push(`- The first ${MAX_ANNOTATIONS} are shown. The full list is in the log.`);
    out.push("", `Remove what you don't need. Declare the rest in ${code(POWERS_FILE)}, one per line, with a reason:`, "", "```");
    for (const p of undeclared.slice(0, MAX_ANNOTATIONS)) out.push(oneLine(`${p.key} # your reason`).replace(/`/g, "'"));
    out.push("```");
  }
  if (missingReason.length > 0) out.push("", `${missingReason.length} line(s) in ${code(POWERS_FILE)} need a reason after ${code("#")}.`);
  if (declared.length > 0) {
    out.push("", `### Declared powers to review: ${declared.length}`, "");
    for (const p of declared.slice(0, MAX_ANNOTATIONS)) out.push(`- ${code(p.key)} at ${code(`${p.path}:${p.line}`)}. Reason: ${code(p.reason)}`);
  }
  out.push("::end-sandbox-summary::");
  return { output: out.join("\n"), failed: problems.length > 0 };
}

function main() {
  try {
    const base = process.env.CHAINGUARD_BASE_REVISION;
    if (!base) throw new Error("CHAINGUARD_BASE_REVISION isn't set, so there is nothing to compare with");
    const { output, failed } = report(review({ cwd: process.cwd(), base, head: "HEAD" }));
    console.log(output);
    process.exitCode = failed ? 1 : 0;
  } catch (error) {
    console.log(oneLine(`Promotion could not finish, so it can't say this is safe: ${error.stderr || error.message}`));
    process.exitCode = 2;
  }
}

module.exports = { main, report, review };
