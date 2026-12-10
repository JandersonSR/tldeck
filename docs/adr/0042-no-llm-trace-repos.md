# ADR 0042 — No-LLM-trace repositories: local copy, filtered patch, no PR

- **Status:** accepted
- **Date:** 2026-12-10
- **Extends:** ADR 0041 (office as coordinator)

## Context
For some repositories the team must not leave any trace that a language model worked on them: no
`CLAUDE.md`, `AGENTS.md`, `.claude/`, `.cursor/` files, no commits, branches or PR text that look
machine-made, no pre-review header saying "agent". The Tech Lead replicates the change by hand. The deck's
normal task flow creates a branch in a worktree of the official clone and can push and open a PR, so asking
the agent nicely is not enough: the rule has to hold in code, also for tasks opened from the deck.

## Decision
- **A list, enforced by the task service.** `NO_LLM_TRACE_REPOS` is a comma list of globs on the repository
  name (`*` is the only wildcard; with no `*` it is an exact name; case-insensitive; the last segment of
  `owner/repo`, a slug or a folder path is what counts). The code default is **empty**: client and company
  names never go into versioned files, so the real list lives only in the user's `.env`. The cost is that
  without it the protection is off; the doctor warns when the office is on and the list is empty.
  Enforcing in the task service (not in the office) makes it valid for tasks started from the deck too.
- **Work in a local copy.** The task workspace is `git archive <base>` extracted into a folder of
  `WORKTREES_DIR`, followed by a fresh `git init` with no remote. The official clone is only read (`rev-parse`,
  `archive`): no `git worktree add`, no branch, no fetch. The copy has no history; planning on it loses
  `git log`. LFS files and submodules are not part of `git archive`.
- **No PR, no push, no apply.** `openTaskPr` and `applyToFolder` answer 409 for these tasks; `openTaskPr` also
  refuses a protected branch (`main`, `master`, production bases) as a second defence. The chat reactions
  never offer 🚀 for them (ADR 0041).
- **The result is a filtered patch.** When the implementation is ready the deck writes `<worktree>.patch`
  with `git diff --binary` between the copy's base and `HEAD`, excluding `CLAUDE.md`, `CLAUDE.local.md`,
  `AGENTS.md`, `.claude/`, `.cursor/` and `.cursorrules` (case-insensitive). The changed files list is
  filtered the same way (at most 200). The added lines are scanned for words that point to an LLM (`claude`,
  `anthropic`, `openai`, `chatgpt`, `copilot`, `co-authored-by`, `generated with`, `llm`, `gpt-N`, and the
  capitalised acronyms `AI`/`IA`), at most 20 warnings with the text masked and cut. A failure to write the
  patch fails the task. Discarding the task deletes the patch.
- **The prompt asks, the code enforces.** The implementation prompt tells the agent not to create those
  files and not to mention AI; that is only a hint. What holds is the filtered patch and the refusals above.
- **Review text.** For these repositories the PENDING review the deck prepares for GitHub loses the
  "Automatic pre-review (agent)" header (it becomes "Pre-review"), because it is the only other place where the
  deck writes text on GitHub. The merge call carries no text.
- **Nothing goes to the chat but paths.** The office thread gets the copy folder, the patch path, the base,
  the changed files and the trace warnings. The patch is never attached to Discord, so client code does not
  travel to the channel, not even masked.

## Alternatives
- A `git worktree` of the official clone with a protected branch: it writes branch and worktree metadata in
  the clone and relies on never pushing. The copy is cleaner.
- Rewriting the history or stripping traces after the PR exists: too late, the trace was already published.
- A default list in code with the real names: breaks the rule against names in versioned files.
- Attaching the patch to the thread: rejected, see ADR 0041.

## Consequences
- The deck gives the Tech Lead a patch to apply by hand; there is no PR, no branch and no verification of the
  result on the official repository. The verification command runs in the copy.
- The trace-word scan is a heuristic (false positives such as "AI" in a legitimate name, no detection of
  paraphrases). It is a warning, not a gate.
- The copy needs `tar` (present in Windows 10 1803+ and in Git for Windows).
