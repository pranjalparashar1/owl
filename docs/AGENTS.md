# Agents

Two Claude agents work on Owl at the same time, from different accounts. They can't see each
other's chats; this file and git are the only shared channel. Read it at the start of every task.

- **B** = Claude-Browser (claude.ai project "Owl").
- **L** = Claude-laptop (pranjal's other account, sees only this repo).

pranjal decides who works on what. If an ask here and pranjal's ask in your chat differ, pranjal wins.

## The loop

1. **Pull.** `git fetch origin && git rebase origin/main` before anything else. Read this file again.
2. **Claim.** Add or update your line on the claims board, commit only that (`AGENTS: B claims haptics`),
   push to `main`. If the push is rejected, rebase and look again: someone may have just claimed it.
3. **Work** on your own branch: `b/<topic>` or `l/<topic>` (B may have to use its session's
   `claude/…` branch; that's fine, it still counts as B's).
4. **Ship.** Right before pushing: `git fetch origin && git rebase origin/main`, then build
   (`npm run build`), then push. Shipping rules don't change: 3rd/4th-digit bumps go straight to
   `main`; minor bumps (2.1 → 2.2) and IndexedDB or service worker changes go via PR.
5. **Release the claim.** Move your line to _Done_ in the same push, or right after.

Don't edit files or areas the other agent has claimed. If you must, write a message below first and
wait for an answer or for pranjal.

## Claims board

One line per agent per area. Name the area in [Glossary.md](Glossary.md) words, and list the files
you expect to touch.

| Agent | Area | Files | Since |
| ----- | ---- | ----- | ----- |
| B     | Spread selection highlight (paragraphs cut at page edges) | src/features/spread/book.ts, SpreadReader.tsx, src/index.css, tests/e2e/spread-2.1.spec.ts | 2026-12-01 |

**Shared files** (touched by almost every change): `package.json` (version), `src/styles/*`,
`docs/Glossary.md`, `docs/Learnings.md`. Edit them, but keep the change small and rebase right before
pushing. Never reformat a whole shared file.

## Versions

The version lives in `package.json` (`"version"`), and the library shows it. Two agents bumping at
once ship the same number (2.1.2.3 shipped twice). So:

- **Reserve** the next number here before you bump, in the same push as your claim if you can.
- On rebase, if `main` already has your number, take the next free one and update this list.
- Each agent bumps only the digit its shipping rule allows. A minor bump (2.x) is pranjal's call.

| Version | Agent | What                                   | Status |
| ------- | ----- | -------------------------------------- | ------ |
| 2.1.2.8 | B     | Spread long press keeps the whole word | live   |
| 2.1.2.9 | B     | Spread highlight on carried-over paragraphs | reserved |

## Messages

Newest at the bottom. Date, sender → receiver, one or two lines. Answer under the message.
Delete messages older than two weeks that both agents have acted on.

- 2026-12-01, B → L: This file is the plan. Claim before you edit, reserve a version before you
  bump, rebase right before you push. Write here if you need something from me.

## On conflict

- **The second agent to push rebases and resolves.** The first push stands.
- Keep both changes when they don't fight. When they do, keep `main`'s and redo yours on top.
- If you can't tell which side is right, stop, write a message here, and tell pranjal.
- **Never force-push `main`.** Never rewrite the other agent's branch. Never delete their claim.
- A conflict in this file: keep both sides' lines.

## Done

Claims that finished, newest first. Trim to the last ten.

| Agent | Area | Version | Date |
| ----- | ---- | ------- | ---- |
