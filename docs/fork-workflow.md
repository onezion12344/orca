# Sheepgentics Fork Workflow

Sheepgentics is the owner's fork of [Orca](https://github.com/stablyai/orca). It keeps the public Orca
trunk and adds a small set of owner-specific patches — the CLI and bot surfaces the owner's departments
run on. This document covers how the fork takes changes, how it follows upstream, and where builds run.

The fork is public: <https://github.com/onezion12344/orca>

## Remotes

| Remote     | URL                                        | Role                                                          |
| ---------- | ------------------------------------------ | ------------------------------------------------------------- |
| `origin`   | `https://github.com/onezion12344/orca.git` | The fork. Push branches here and open PRs against its `main`. |
| `upstream` | `https://github.com/stablyai/orca.git`     | Public Orca. Fetch only; never push.                          |

On a fresh clone:

```bash
git remote add origin https://github.com/onezion12344/orca.git
git remote add upstream https://github.com/stablyai/orca.git
git fetch --all --prune
```

## Branch strategy

- `main` is the fork trunk. It stays releasable: it is the last merged PR plus the last upstream merge.
- Feature work happens on `sheepgentics/<topic>` branches cut from an up-to-date `main`, for example
  `sheepgentics/bot-rename`. One topic per branch and PR.
- PRs target `origin/main`, never `upstream/main`. When a patch is upstreamable, it also gets a separate
  branch and PR against `stablyai/orca`.
- Force-pushing is forbidden on every branch. It breaks review history and invalidates the caches CI
  keeps for the branch.
- No direct pushes to `main`. A change lands through a PR with a green **PR checks passed** run.
- Emergency direct push: only when GitHub Actions is unavailable or a security fix cannot wait. Push a
  normal commit (never force), open a PR for it immediately, and get that PR green.

## Monthly upstream merge

Upstream moves fast; the fork merges it once a month rather than chasing every commit.

1. `git fetch upstream --prune`
2. `git switch main && git pull --ff-only origin main`
3. `git switch -c sheepgentics/upstream-merge-YYYY-MM` (the current year and month)
4. `git merge upstream/main`
5. Resolve conflicts. Prefer upstream's structure; re-apply fork behavior in the smallest form. If a
   conflict shows a patch is no longer needed, delete it instead of re-applying it.
6. `git push -u origin HEAD`, open a PR into `origin/main`, and let GitHub Actions verify it.
7. Merge with a merge commit, not a squash, so upstream history and the next merge base stay intact. Put
   the merged upstream range (`git log --oneline <previous-merge>..upstream/main`) in the PR body.

Never squash an upstream merge: it rewrites upstream commits and makes the following month's merge worse.

### Engineering automation

Engineering owns an Orca automation that starts this merge on the 1st of every month at 09:00 HKT
(Asia/Hong_Kong). It fetches upstream, creates `sheepgentics/upstream-merge-YYYY-MM`, merges
`upstream/main`, pushes the branch and opens the PR. Conflict resolution and the final merge stay with
the owner. If the automation is late or missing, run the steps above by hand with the same branch name
and PR shape, so the next month stays predictable.

## CI and builds

- GitHub Actions is the only build system. PRs run **PR Checks**; pushes to `main` run **Main push lint**.
- Builds, packaging, signing and release artifacts run in Actions only.
- Do not build locally on the Mac or on A1. No `pnpm build`, packaging, signing or native builds there;
  the PR's Actions run is the source of truth for whether a change works.
- Read-only checks (lint, typecheck, one test file) are fine anywhere while editing, but they never
  replace the PR's Actions run.

## Keeping patches small and upstreamable

- Prefer additive surfaces — a new CLI verb, a new shared schema field — over edits to engine internals.
- Keep each patch in its own module with a concrete name, following the repository's `AGENTS.md`.
- Guard platform and remote-host behavior the way upstream does; the fork supports local, SSH/remote and
  folder workspaces exactly like upstream.
- If a patch fixes a general bug, send it upstream as its own PR and drop it from the fork once merged.
- Record every fork-only idea or patch in [BACKLOG.md](./BACKLOG.md).

## Merge and release rules

- A PR merges only when **PR checks passed** is green and the diff contains only its topic.
- Feature PRs are squash-merged to keep `main` linear. Upstream merges are merge commits.
- The fork does not cut its own releases. Orca releases come from `stablyai/orca`; a fork build, when one
  is needed, runs from a tag on `main` through GitHub Actions, never locally.
- Release version bumps, tags and changelogs are not part of feature PRs.
