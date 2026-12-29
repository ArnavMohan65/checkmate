# Promotion

A [Chainguard Check](https://www.chainguard.dev/docs/chainguard/checks) that fails a pull request when it quietly gives your project new powers.

In chess, a pawn that reaches the far side gets promoted, and the player has to say what it becomes. This Check asks the same of a pull request. If a change, often one written by a coding agent, lets your project do something it couldn't do before, someone has to say so.

| Power | What it finds | Where it looks |
|---|---|---|
| `network` | A host the repo has never used | JavaScript, TypeScript, Python |
| `secret` | A new variable such as `STRIPE_KEY` or `API_TOKEN` | JavaScript, TypeScript, Python, GitHub Actions |
| `commands` | A file that starts running commands or evaluating code | JavaScript, TypeScript, Python |
| `install` | A new or changed `preinstall`, `install` or `postinstall` script | `package.json` |
| `ci` | New `write` permissions or `pull_request_target` | GitHub Actions |
| `agent` | A new MCP server, allowed tool or hook | `.mcp.json`, `.claude/settings.json` and similar |

It only reports what the pull request adds, so powers you already have stay quiet.

## Add it to your repo

Copy the one file. It needs no setup, no secrets and no network access.

- **You have no Checks yet, or you use a `.chainguard/ci/` folder:** copy [`.chainguard/ci/promotion.yaml`](.chainguard/ci/promotion.yaml) to the same path in your repo.
- **You have a `.chainguard/ci.yaml` file:** copy it to `.chainguard/promotion.yaml` instead.

Then run `chainctl checks validate .` and open a pull request. When it has something to report, it shows up as `presubmit / promotion / promotion`.

There is nothing you need to change. To report without blocking merges, add `advisory: true` under `promotion:`.

## When it fails

Each finding points to a file and line. You have two ways to fix it:

1. Remove the power if the change doesn't need it.
2. Declare it in a `.powers` file at the root of your repo, with a reason:

```
network api.stripe.com # card payments
secret STRIPE_KEY # card payments
```

The failure message gives you the exact line to add. Declared powers are listed in the Check's summary, so a reviewer sees each one and its reason.

An agent can add that line too. The point is that it can't stay silent about it. If you want a person to approve every new power, add `.powers` and `.chainguard/` to your `CODEOWNERS` file and require code owner review.

## What it can't do

- It reads text and doesn't run your code. Code that hides what it does, such as a web address built from pieces or a secret whose name is worked out at run time, gets past it.
- It skips tests, docs, examples and vendored code.
- It doesn't look inside the packages you install.
- A pull request can edit the Check itself. Protect `.chainguard/` with `CODEOWNERS`.

## Work on it

The Check is generated from `src/`. You need Node.js 22 and git, and there are no packages to install.

```bash
npm test         # run the tests
npm run build    # rebuild .chainguard/ci/promotion.yaml after changing src/
```

## Licence

[MIT](LICENSE)
