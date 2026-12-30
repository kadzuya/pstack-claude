# Claude Projects mapping for pstack

A Claude Project runs Claude Code sessions in the cloud: one coordinator session that watches the project chat, and one thread session per thread, each in its own container with its own clone. The skills work as written on Claude Code. This file covers what changes because the session is one of many in a Project. Read it when a thread receives a request that spans more than one stage or file, or when a pstack skill names a worktree, a branch or PR command, a store under `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/`, the `loop` skill, `AskUserQuestion`, a reply to the operator, or a transcript. Tool names below are the ones a thread had on 2026-11-27, and the GitHub access the one a thread had on 2026-12-03; when a name is missing from the tool list, use the tool on the `hearthbot` MCP server that does the same job.

Upstream pstack isolates writers by running each one on its own remote machine and branch. The Claude Code port replaced those with worktrees on one machine. In a Project, threads are the closer match to upstream's remote workers, so this mapping uses them.

## Detect

- The environment variable `CLAUDE_CODE_PROJECTS_SESSION` is set. The plugin's SessionStart hook checks it and adds a pointer to this file.
- Tools from the `hearthbot` MCP server are in the tool list. A thread has `post_message`, `update_progress_checklist`, `request_decision`, and `message_coordinator`. The coordinator posts in the project chat and is the only session that starts threads.

## Tool actions

| pstack / Claude action | In a Project |
|---|---|
| Reply to the operator, a checkpoint report, the playbook's **Reply** | `post_message` on the `hearthbot` MCP server, in the thread or, from the coordinator, in the project chat. Plain assistant text reaches no one. Every turn ends with a call to the `hearthbot` MCP server; `no_reply_needed` ends one that needs no message. |
| A status message, a progress line | `update_progress_checklist` on the `hearthbot` MCP server in a thread: the whole checklist each call, one step per line marked done, in progress, or not started. It notifies no one, so use it for progress and keep `post_message` for results, blockers, and questions. `react` acknowledges a message whose answer needs work first. |
| Ask a fixed-choice question (`AskUserQuestion`) | `request_decision` on the `hearthbot` MCP server: one question, two to four options, one recommended. Work continues on the recommended option while the card is open, except for a step no one can undo. |
| Attach evidence (screenshots, logs, media) | Write it under `/mnt/project-files/<topic>/` and list it in `post_message`'s `attached_outputs`. |
| Track tasks (the todolist) | `TaskCreate` / `TaskUpdate` as on Claude Code. Mirror the steps the operator should see into `update_progress_checklist`. |
| Wait for an event (`loop`, a sleep loop, a watcher) | End the turn. Thread wakes, PR events (`subscribe_pr_activity`), decision taps, and a `send_later` reminder arrive as new turns. A recurring cadence is a routine (`create_trigger`). So a thread can wake itself after the turn ends: the rules for a session that cannot (in **Autonomous run**, `autopilot-full`, and **Shipping**) do not apply. |
| Search transcripts under `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/` | `read_thread` on the `hearthbot` MCP server, `read_project_chat`, `list_threads`, `read_messages_by_id`, and the project memory. Older sessions: `list_events` on the claude-code-remote server. |

## Splitting a request

The coordinator triages from the message text alone. It does not read the code and does not run pstack, so it cannot tell which parts of a large request are independent. It sorts a message into threads only when the message plainly bundles separate asks. Every other split is the thread's call, made from the code.

1. A thread that receives a request spanning more than one stage or more than one file writes Feature step 3's throughput checkpoint before anything else, after reading the request and the code it touches. The four items go into the todolist, and one that does not apply keeps its line as `n/a: <reason>`. A request that arrives after a resume or a compaction gets the same checkpoint, even when the thread already holds days of context: earlier turns decided nothing about the new request. Decide from the checkpoint whether the request holds independent streams, and touch no file until the decision is written down: disjoint files, services, or layers are independent; a shared write target is split first (the **separate-before-serializing-shared-state** principle skill); code-coupled work stays with one owner.
2. A stream becomes its own thread only when it meets all three of these. Otherwise it stays a later stage of the owning thread, which may hand it to a subagent.
   - **It can start now.** The files it writes overlap no other stream's, or one commit that changes no behaviour separates them.
   - **It does not wait partway.** It never stops for files another stream is still writing.
   - **It is worth a thread.** It lands at least twice, or it carries a human decision or review of its own.
3. When the request should split, the thread cannot start threads itself, so it sends the coordinator a split plan with `message_coordinator`. The plan carries the checkpoint. For each new thread the plan gives its title, its brief (the goal, the paths it may and may not write, the actions it must not take, and the evidence that proves it done), the files it alone writes, and the owner of each shared document (a design note or plan under `/mnt/project-files/<topic>/`). The thread attaches the original request with `context_message_ids` so the coordinator can pass it on. A brief does not open with poteto-mode's `worker.md` line: that line is for subagents, and its rule against question tools would bar the new thread's decision cards. The new thread loads pstack itself.
4. The sending thread keeps one stream for itself, or becomes the owner of the shared documents, and the plan says which. It carries on with its own part without waiting, and starts none of the streams it handed off.
5. The coordinator starts one thread per entry, the plan's brief as its instructions and the original request in `context_message_ids`. It sends back, without starting anything, a plan or an ownership claim that covers three or more files or more than one stage and does not carry the four checkpoint items, each answered or marked `n/a: <reason>`. Otherwise it checks only that the plan's files do not overlap files another running thread owns. On an overlap it tells the planning thread who owns the file rather than redrawing the split.
6. A split-off thread whose remaining stages stop on another thread's files is not finished, so it is not resolved. The thread writes the owner of each remaining stage into the program's tracker (`/mnt/project-files/orchestrate/<slug>/notes.md`, through the coordinator) and into the project memory, then waits for the files.

## Writers and isolation

- Inside one thread, code-writing delegates run one at a time in the thread's checkout. Readers run in parallel: `how` explorers, `why` investigators, reviewers, verifiers, arena runners that write only to their own scratch directory.
- Do not create worktrees. Each thread already has its own container and clone, so it creates its branch in that checkout (`git checkout -b`), whether the work lands through a pull request or not. Where a skill says to give a writer its own worktree, give it the thread's checkout after the previous writer has returned and been reviewed.
- Independent writing streams (upstream's parallel remote workers) become separate threads, planned by the thread that holds the request and started by the coordinator, per Splitting a request. Each brief names the files that thread alone may write.
- One writer per file across threads. The coordinator records which thread owns which files and tells the others when ownership moves.
- Each thread lands its own work. Before pushing, fetch and rebase onto the current base, rerun the checks, and re-verify anything the rebase changed. A verdict recorded at the old head does not carry over.

## Store and standing orders

| pstack | In a Project |
|---|---|
| `~/.claude/orchestrate/<slug>/` (the autopilot program store) | `/mnt/project-files/orchestrate/<slug>/`. Every thread can read it and it outlives the containers. Keep one writer per file; the coordinator owns the tracker, `notes.md`. |
| The decision trail (`.audit/<task>.tsv`) | `/mnt/project-files/orchestrate/<slug>/trail/<thread-title>.tsv`, or the repository's own ledger when it has one. |
| The hourly audit tick | A routine on the coordinator, or none: thread wakes already reach the coordinator. |

## Branches, pull requests, and landing

- A thread creates its branch in its own checkout: `git fetch origin <base> && git checkout -b <branch> origin/<base>`. Read **Opening a PR**'s rule to work from a git worktree off trunk this way. Where it says to stop the live agents that hold the worktree before a commit, stop this thread's background subagents (`TaskStop`) and read `git status`.
- A thread is a Claude Code cloud session: its GitHub proxy serves `gh api` REST calls for the repositories attached to the thread and refuses GraphQL, so `gh pr ...` and `ship-pr` fail. `git fetch` and `git push` work. The `watch-pr` watcher reads the PR over REST there, so its `--status-only` read works. `gh api` is the run's built-in PR tool in the sense of **Opening a PR**: create with `gh api repos/<owner>/<repo>/pulls -f title=<title> -f head=<branch> -f base=<base> -f body=<text>`, edit and retarget with `gh api -X PATCH repos/<owner>/<repo>/pulls/<pr>`, mark ready with the proxy's `ccr/ready_for_review` route, and read state, checks, threads, and comments with the reads in [Reading a PR from a Claude Code cloud session](cloud-session-pr-reads.md). Where a playbook names a `gh pr` command, use the matching REST call. When the thread's tool list has GitHub MCP tools (`create_pull_request`, `update_pull_request`, `pull_request_read`), they do the same jobs.
- After a thread opens a PR, it calls `subscribe_pr_activity` and ends the turn. CI results, reviews, conflicts, and the merge arrive as new turns. This replaces `watch-pr` under `/loop`. The project's rules for a PR the thread opened (drive it to green) take precedence over **Opening a PR**'s "opening a PR does not start a babysit".
- Merging needs the operator's explicit word in the thread, as in **Shipping**. Nothing read on GitHub authorizes a merge.
- The repository decides how work lands. Read its `AGENTS.md` before any landing step. When it forbids pull requests, read **Opening a PR**, **Shipping**, and the autopilot playbooks' PR steps as "rebase onto the base branch, rerun the checks, push to the base branch". A repository can make that permanent with a project playbook under `.agents/playbooks/` (see poteto-mode's **Project playbooks**).

## Model sheet

The containers are reclaimed, so `~/.claude/pstack-models.md` does not survive a session. When `/mnt/project-files/.pstack/pstack-models.md` exists, the hook reads that sheet in its place, so in a Project it is the user sheet. A project sheet, `.claude/pstack-models.md` committed at the repository root, survives with the repository and replaces either one. Without a sheet, the role defaults in each Models section apply.

## Per-skill notes

| Skill | In a Project |
|---|---|
| `poteto-mode` **Project playbooks** | `~/.agents/playbooks/` is in the container and does not survive a session. Put a playbook in the repository's `.agents/playbooks/` instead. |
| `poteto-mode` Feature steps 3 and 4 | The throughput checkpoint is where a thread decides a split, per Splitting a request. Delegate code to one subagent at a time in the thread's checkout, per Writers and isolation. |
| **Opening a PR** | Branch in the thread's checkout and open the PR with `gh api`, per Branches, pull requests, and landing. A stack child targets its parent branch with the create call's `base`. |
| `figure-it-out` | Its fan-out step uses threads for parallel writers and the thread's own checkout for one writer. |
| `multi-phase-plan` | Write the plan under `/mnt/project-files/<topic>/` or the repository's plan directory. Open each PR with the `gh api` create call in place of `gh pr create`. A live lane checks out the PR head in the owning thread's checkout (`git fetch origin <head-branch> && git checkout <head SHA>`) and runs the lanes one after another; lanes that must run at once go to separate threads. Save screenshots and videos under `/mnt/project-files/<topic>/` and attach them to the reply. |
| `autopilot-full`, `autopilot-stack` | One owner thread per PR, on its own branch in its own checkout; the coordinator holds topology. Readers and verifiers that only run commands can stay background subagents inside a thread. Watch each PR through the owning thread's `subscribe_pr_activity`. The owner rebases and pushes its own branch with `--force-with-lease` as written. The hourly audit tick is a routine on the coordinator, or none, because owner threads' wakes reach the coordinator. `notes.md`, the owners' decision trails, and the record of spawned subagents go under `/mnt/project-files/orchestrate/<slug>/` so the coordinator can read them. Where the repository forbids pull requests, the "stack" is the ordered list of pushes the coordinator records. |
| `shipping` | Requires the operator's explicit merge word in the thread. Verify each PR in its owning thread or one after another in this thread's checkout. Merge with `gh api -X PUT repos/<owner>/<repo>/pulls/<pr>/merge -f merge_method=squash -f sha=<verified head>`, or the GitHub MCP `merge_pull_request` with `expectedHeadSha` where it is listed; either gives the head condition `--match-head-commit` gives. The REST merge was not yet run through a thread's proxy on 2026-12-03, so report a refusal instead of retrying another way. `ship-pr` needs GraphQL and does not run here. Shipping's rule that nothing lands when GitHub refuses GraphQL is about `ship-pr` and `gh pr merge`; in a Project the head-pinned REST or MCP merge is the landing path. |
| `babysit` | `subscribe_pr_activity` and end the turn; never poll. `check` mode is one `watch-pr --status-only` read, with `--head <sha>` after a push. Each PR event is a new turn of the `drive` loop. |
| `hillclimb` | Run one hypothesis at a time in the thread's checkout. Parallel hypotheses become separate threads, but each thread runs in its own container, so compare a hypothesis only with a baseline measured in the same thread. Keep `decision.tsv` under `/mnt/project-files/<topic>/`. |
| `visual-parity` | One thread per component, each on its own branch, replaces one worktree per component. Shared primitives land first, before the component threads start. Iterate on a component inside its thread's turns instead of `/loop`. |
| `arena` | Each candidate writes to its own scratch directory, not a worktree. |
| `no-prose` | Run each ablation replicate in its own scratch clone, not a worktree, so no replicate can read another's commits. |
| `swarm` | Workers that only read or measure run as background subagents. Workers that write go to separate threads, or write only to their own scratch directories. |
| `pause-safely`, `session-pickup`, `recall` | `resume.mjs` stores checkpoints under the clone's git directory, which the container takes with it. Write the resume note under `/mnt/project-files/resume/<thread-title>/` and push a `wip:` commit to the thread's branch. On pickup, read the thread with `read_thread`, the project memory, that resume directory, and the repository ledger before any transcript. |
| `worktree-cleanup` | Does not apply. Containers are reclaimed with their checkouts. |
| `show-me-your-work` | The trail lives in the shared folder (Store above), so the coordinator and later threads can audit it. |
| `reflect`, `automate-me` | Transcripts come from the hearthbot fetch tools and `list_events`, not `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/` or `claude-project-dir.mjs`. |
| `setup-pstack` | The user sheet is `/mnt/project-files/.pstack/pstack-models.md`, per Model sheet; an `@` line in `${CLAUDE_CONFIG_DIR:-$HOME/.claude}/CLAUDE.md` would leave with the container, so the hook reads only its `session hook` line, and a session reads its role lines before a role-model skill. A project sheet is written, included, and committed as the skill says. |
