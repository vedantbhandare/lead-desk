# AGENTS.md

## Rules

- Fix the app as it is. No rewrite, unrelated refactors or unneeded dependencies.
- Clean, secure code. Never edit an applied migration; add a new one that keeps existing data.
- Check README production claims against official platform docs; some may be wrong.
- One commit per problem (test and fix together), and commit work in progress at least every 30 minutes. Never amend, squash, rebase, force-push or backdate.
- Never create or edit TRANSCRIPT.md.
- Never claim anything you haven't run and verified.

## Workflow Loop (for each problem, one at a time)

a. Find the root cause, with file and line.
b. Write a test that reproduces production conditions (timezone, multiple instances, slow round trips, concurrent requests, existing data) as relevant.
c. Run it and confirm it fails for the expected reason.
d. Make the smallest fix.
e. Run that test and the full suite. If anything fails, diagnose, change approach and repeat.
f. Add to `INCIDENTS.md` in plain English: how it was found, cause, fix, remaining limits.
g. Commit and push.
