// Packs src/ into one YAML file, because a Check people copy can't rely on helper scripts.
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const target = join(root, ".chainguard/ci/promotion.yaml");
const read = (name) => readFileSync(join(root, "src", name), "utf8").trimEnd();
const asModule = (source) => `(() => {\nconst module = { exports: {} };\n${source}\nreturn module.exports;\n})()`;

function build() {
  const importLine = 'const engine = require("./engine.js");';
  const run = read("run.js");
  if (!run.includes(importLine)) throw new Error("src/run.js no longer imports the engine the way the build expects");
  const script = `${asModule(run.replace(importLine, () => `const engine = ${asModule(read("engine.js"))};`))}.main();`;
  const indented = script.split("\n").map((line) => (line ? `      ${line}` : "")).join("\n");
  return `# Promotion: fails a pull request that quietly gives your project new powers.
# Copy this file to .chainguard/ci/promotion.yaml. If your repo has a .chainguard/ci.yaml,
# copy it to .chainguard/promotion.yaml instead. It needs no setup and no network access.
#
# Generated from src/ by \`npm run build\`. Don't edit it by hand.
version: 1
environment:
  packages: [git, nodejs-22]
checks:
  promotion:
    description: >-
      Finds new hosts, secrets, commands, install scripts, CI permissions and coding agent
      permissions that a pull request adds without declaring them in the .powers file.
    timeout: 5m
    shell: nodejs-22
    script: |
${indented}
`;
}

if (require.main === module) writeFileSync(target, build());
module.exports = { build, target };
