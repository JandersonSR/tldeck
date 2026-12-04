# ADR 0032 — Authorize merge from the deck

- **Status:** accepted
- **Date:** 2026-12-04

## Context
Reviews and approvals already happen on GitHub, and the deck already knows which PRs wait for approvals.
The last step (clicking "Merge") still means leaving the deck. A button would save that trip, but a merge
is the one action here that changes shared code, so it must never happen on its own and never because of
something an agent, a page or a script decided.

## Decision
A merge is possible only from a human click in the deck, behind several independent locks:

- **Off by default.** `MERGE_AUTHORIZE=on` turns it on; `MERGE_METHOD` (`repo` by default, or `squash`,
  `merge`, `rebase`) picks the method. While off, every merge request is answered with 403 and no
  candidates are listed.
- **Two steps.** `GET /api/merge/check?url=` reads the PR live from GitHub and applies the rules. Only when
  all of them hold does it return a token. `POST /api/merge` then merges.
- **Token.** HMAC-SHA256 over `url|sha|method|expiry`, keyed with a random secret created at process start
  (never stored, so a restart invalidates every token). It lives 5 minutes, is compared in constant time
  and works **once**: it is marked as used before any network call.
- **Re-check and pinned SHA.** Right before merging the server reads the PR again, re-applies the rules and
  requires the head commit to equal the SHA the owner saw. The `PUT /pulls/{n}/merge` call carries that
  SHA, so GitHub itself refuses the merge if the branch moved in the meantime.
- **Rules.** The PR is open and not a draft; the base is **never** a production branch (`production*` and
  `DEPLOY_PROD_BRANCHES`); the checks of the head commit are all green; it is approved (by the review
  decision, or by the latest review of each person when GitHub has no decision, ignoring the author);
  GitHub says it is mergeable; the method is allowed by the repository.
- **Local only.** The POST needs the deck's own `Origin` (loopback host and the deck's ports) on top of the
  usual guard (fixed Host, `X-Agent-Board` header). A request without `Origin` is refused.
- **One merge per PR at a time.** A per-PR lock answers 409 to a concurrent attempt.
- **Audit.** Every attempt is written to `deck_merge_audit` (time, PR, base, expected SHA, method, result
  `merged`, `refused` or `error`, reasons, merged SHA, masked error). `GET /api/merge/audit` lists it.
- **The screen.** The button appears only for candidates. The dialog shows the title, the branches, the
  short SHA (full SHA in a tooltip), the method, the checks and the approval, and the merge button stays
  disabled until the owner ticks "I reviewed this PR".

## Agents never merge
Agents (review, task, office) do not call this route and cannot be configured to. The agent tool lists keep
`gh pr merge`, `gh api`, `git push` and network tools denied. Office agent files that grant unrestricted
`Bash` are forbidden: with it an agent could reach the local API or run `gh` directly and walk around every
lock above. The doctor warns when merge is on without GitHub access.

## Alternatives
- Auto-merge when everything is green: removes the human decision this tool exists to keep.
- A plain "confirm" prompt without a token: a page or script on the machine could skip the prompt.
- Merge through the `gh` CLI: the token would be shared with the shell tools agents can use.

## Consequences
- The GitHub token needs permission to merge; without it the result is a clear `token_permission` refusal.
- Production branches still need a manual merge, by design.
- Restarting the deck while a dialog is open makes its token invalid; the dialog checks again.
