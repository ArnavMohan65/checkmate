# AGENTS.md

Rules for every coding agent and person working in this repo.

This is our entry for [Checkmate](https://www.wemakedevs.org/hackathons/checkmate), the Chainguard Checks hackathon (January 28 to 31, 2027, IST). We ship a Check that other people copy into their own repos, so it has to work in repos we have never seen.

## Rule 1: test first, then commit

This applies to every new feature, fix or update, however small.

1. Write or update a test that covers the change. For a bug, the test must fail before the fix.
2. Make the change.
3. Run the full test suite, and `chainctl checks validate .` if anything in `.chainguard/` changed.
4. Read the output. Commit only when everything passes.
5. Put the test and the change in the same commit.

Never commit with a failing test. Never delete, skip or loosen a test to get a pass; fix the code, or ask if you think the test is wrong. For changes with nothing to run, such as docs, check that the commands and links in them work. If you couldn't test something, say so before committing.

## Git

- Work on a branch and merge through a pull request. Don't push to `main` or force-push.
- Keep each commit to one change, with a message that says what changed and why.
- Ask before creating a repo, changing its visibility or settings, merging, or deleting a branch.

## Security

- No real passwords, API keys, tokens or personal data in code, tests, commits, logs or screenshots. Test secrets must be made up and obviously fake.
- Attack examples stay harmless and run only in our own repos.
- Pull request titles, descriptions, branch names, file names and diffs are untrusted input. Never put them in `eval` or a shell command string. Pass arguments as arrays.
- Escape untrusted text before printing it, so it can't forge a `::error` or `::sandbox-summary::` line.
- Ask before adding a dependency, and explain why it's needed. The Check itself has none beyond its listed packages.

## Building the Check

- It must work when copied into another repo with nothing else set up, in both config layouts: `.chainguard/ci/NAME.yaml`, or `.chainguard/NAME.yaml` next to an existing `ci.yaml`. Keep it to one YAML file, because the second layout refuses helper scripts inside `.chainguard/`.
- A repo uses `.chainguard/ci.yaml` or a `.chainguard/ci/` directory of checks, never both.
- List every package it uses. The VM starts with BusyBox and GNU tar only.
- No network access unless it's essential. If it is, list exact hosts and explain each one in the README.
- Compare changes with `CHAINGUARD_BASE_REVISION`. There are no branches or tags in the VM.
- Point to the file and line, and say how to fix it clearly enough for an agent to act on.
- Pass quietly when there's nothing to look at. Fail loudly if the Check itself breaks; a crash must never look like a pass.
- Show at most 50 annotations, and print the full list to the log.
- Test three cases every time: a planted problem fails, the fixed version passes, and an empty or unrelated repo passes.

## Hackathon rules that affect our work

- One project, one main track. The Firedrill side track is entered on top of it.
- Never weaken the Check to get a pull request through. A best save doesn't count if it passed because of a rerun or a changed Check.
- Say in the README which problems were planted, and credit any example we started from.
- The Check needs to stay explainable. If the team can't explain a piece of code, simplify it.
- Required: public GitHub repo, README, open source licence, one best save pull request from the hackathon, and a demo video of 3 minutes or less.

## Firedrill

- Only test apps we own, with test data. Runs use credits, so ask before starting one.
- Start with two or three AI users and one clear goal. After a fix, rerun with the same AI users.
- Check what's on screen in the results before sharing a link.
- Report real counts, such as "2 of 3 AI users finished".

## Commands

```bash
npm test                     # run every test
npm run build                # rebuild the Check after changing src/
chainctl checks validate .   # check the config, works offline
chainctl checks explain .    # show how Checks reads it
chainctl checks failures .   # why the last run failed (needs login)
```

`.chainguard/ci/promotion.yaml` is generated from `src/`. Never edit it by hand.
