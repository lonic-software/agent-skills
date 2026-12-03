# agent-skills

Composable workflow skills for high-rigor engineering — planning, delegation, design review, and disciplined shipping — that tighten with use. Built for **Claude Code** today; the portable doctrines are written to travel to other coding tools (Codex, …) as they're ported, which is why installs are namespaced per tool (`claude`).

Two headlines:

- **`/powerup`** — one command that switches the whole disciplined workflow on for a session.
- **`/powerup-auto`** — the same workflow, unattended: it works through your project's queue one item per fresh session, at full rigor, until it spends the share of your weekly usage you gave it.

## `/powerup` — full-rigor mode (start here)

Enabling `/powerup` activates `consult`, `design-doc`, `delivery` and `evolve` at once, plus the composition rules none of them state alone. In this mode the assistant:

- **authors the work itself** — code, tests and designs are written in the main session, whose context is already warm, rather than handed to executor subagents that each pay to rebuild a worse copy of it (measured: delegation moved the growing context, it did not bound it). Subagents are kept for review, grounding and advice, and are resumed across rounds instead of respawned;
- **consults an advisor** — pulls in a more capable model for the calls where judgment is the bottleneck;
- **designs before coding** — when the work involves real design decisions, produces a grounded design first and converges it through attack and grounding loops before implementing (with [tetel](https://github.com/lonic-software/tetel) installed, that design is authored against captured evidence and independently graded — see below);
- **ships with discipline** — the home for the shipping doctrines that keep work high-quality, efficient, and stable as it lands;
- **learns** — when a pattern recurs, proposes folding it into these skills (with your sign-off) instead of drifting.

Every skill also works on its own; `/powerup` just turns them all on together.

## `/powerup-auto` — powerup, on autopilot

```text
/powerup-auto stop at 60%
```

`/powerup` makes one session rigorous. `/powerup-auto` keeps that rigor going across a whole backlog without you in the loop:

- **Finds the queue** — your prompt, memory or CLAUDE.md, a `ROADMAP`/`TODO`/`BACKLOG` file in the repo, or the tracker the project points at. If there is more than one candidate, it asks once, up front.
- **One item per fresh session.** Each item is done under full `/powerup`: designed first when it is design-class, reviewed until no blocker findings remain, and shipped with the delivery discipline. At the item boundary it hands off to a clean session, so context never piles up across items.
- **Spends only what you budget.** You set the stop line as a share of weekly usage, either absolute (`stop at 60%`) or relative (`spend 10%`). It checks usage at every boundary, prices multi-agent steps against the remaining headroom, and won't start a review round it can't finish. An item it can't finish is left resumable with its open findings written down. A half-converged round is never treated as done.
- **Merges only with permission.** You choose the merge authority once: merge after review converges and CI is green, open PRs only, or ask each time.
- **Stays steerable.** It re-reads the queue at the start of every item, so reordering the queue mid-run takes effect. Items marked parked or "ask first" are skipped and listed in the final report.

All the questions come at the start, then it runs unattended. It needs the [`phase-handoff` mod](#mods) to chain sessions; without it, every item ends with a ready-to-paste prompt for the next one. `/queue-run` is the same chain without powerup, for working a queue under the project's own workflow.

## Recommended: pair it with [tetel](https://github.com/lonic-software/tetel)

**[tetel](https://github.com/lonic-software/tetel)** — *making AI-authored design work consistent with itself* — is the strongest single upgrade to what these skills produce. It is a separate MCP server, installed separately; `/powerup` detects it and routes design work to it automatically.

Without it, a design doc is prose an agent wrote and an agent reviewed. Nothing distinguishes a sentence the author checked from one it inferred, and reviewers argue with the reasoning instead of opening the file — the exact failure `design-doc` exists to fight, fought with prose alone.

With it, the design is built inside a tetel workspace where that distinction is mechanical:

- **Every factual claim carries evidence the tool captured** — a file span it read, a command it ran — rather than text anyone typed. Claims that cite nothing are refused at authoring time, not caught at review time.
- **An independent pass re-derives each claim from source**, given the proposition and nothing else — the author's framing withheld — and grades it. A second, adversarial pass attacks what the claims *jointly* support.
- **Judgement never turns into a score.** Findings land in a human-owed partition that never silently passes the run; there is no green wall to hide behind.

Then `/powerup` hands you a design that survived that loop, or an explicit statement that one could not be produced. The second answer is the more useful of the two, and prose review does not generate it.

**Why this improves more than your design docs.** Design quality is upstream of everything: the implementation is built from the design, so a design that was never checked against the code propagates into code that inherits its wrong assumptions. tetel improves the design **directly** and the resulting implementation, tests, and review rounds **indirectly** — which is where most of the benefit actually lands, because that is where most of the work is.

Two of the agents in this repo (`lonic-design-attacker`, `lonic-grounder`) exist only to drive that loop and do nothing without tetel installed. Everything else here works unchanged with or without it — `/powerup` falls back to grounded design docs written the `design-doc` way.

## The skills

| Skill | What it does | Portability |
|---|---|---|
| **powerup** | Turns the whole disciplined workflow on for a session — every skill below, plus the rules for how they work together, cache-aware agent reuse, and phase handoffs | Claude Code (the Skill/agent machinery) |
| **consult** | Brings in a second, more capable model for the moments where judgment — not typing — is the bottleneck | Claude Code mechanics; the *when-to-consult* doctrine is portable |
| **design-doc** | Insists on a grounded design doc before code when the work involves real design decisions, so the load-bearing assumptions surface and get tested before they cost you | **Portable** — near-pure engineering method |
| **delivery** | The home for the shipping doctrines that keep work high-quality, efficient, and stable as it lands | Mostly portable; the review-routing section is built on `/code-review` |
| **evolve** | Lets a recurring pattern harden into a durable rule, so the skills sharpen with use instead of drifting | Portable idea; the advisor-gate + memory system are Claude Code |
| **queue-run** | Works through a project's queue unattended, one item per fresh session, until weekly usage reaches a threshold you set for the run (`/queue-run stop at 60%`) | Claude Code; hands off via the `phase-handoff` mod |
| **powerup-auto** | `/powerup` + `/queue-run` in one: the queue, worked at full rigor | As above |
| **queue-fleet** | `/queue-run` with N workers at once, one per worktree slot, coordinated by one script (`/queue-fleet start 2 stop at 60%` starts a background worker per slot) | Claude Code; git worktrees; see [Queue fleet](#queue-fleet) |
| **powerup-fleet** | `/powerup-auto` as a fleet: the same slots, each worked at full rigor | As above |

`orchestrate` and its `lonic-exec-*` executors were retired in favour of the main session authoring the work itself; see *You are the author* in `powerup`.

Everything lives under `claude/` because even the doctrine-heavy skills reference Claude Code constructs (the `/code-review` command, the advisor agent, the memory system). The **engineering principles** inside `design-doc` / `delivery` / `evolve` carry over to any agent framework; the **mechanics** don't. If this repo ever grows a non-Claude implementation, those doctrines are the parts worth porting.

## The agents

Six subagents the skills spawn, under `claude/agents/`:

- `lonic-advisor-{low,medium,high,xhigh}` — the read-only advisor for `consult`, by effort (low = narrow questions you can grade at once; medium is the default).
- `lonic-design-attacker`, `lonic-grounder` — the [tetel](https://github.com/lonic-software/tetel) design loop: you author the memo against captured evidence, the attacker attacks what its claims jointly support, and the grounder re-derives each owed claim from source with the author's scope withheld. **These two require tetel** and are inert without it; the advisors are unaffected.

The `lonic-` prefix is a brand namespace so these don't collide with your own agents.

Model names (Fable / Opus / Sonnet) are Anthropic-specific. The two design agents run on **Opus** deliberately: they are long, tool-heavy loops, and running them on Fable was measured consuming an extreme amount of tokens for the same work — not a default anyone should inherit. The advisor is the opposite case, being consulted rarely and for judgment only, so its **model and default effort are a per-user preference** stored at `~/.claude/lonic/advisor.md`; `consult` asks once on first use (recommending Fable, with its plan/cost caveats, and Opus as the strong alternative) and remembers.

Whether agents keep a project's issue tracker up to date is a per-user preference too, per project, stored at `~/.claude/lonic/trackers.md` (`delivery` §C): a project with a tracker and no entry is asked about once, `no` and `none` leave the tracker untouched, and nothing is inferred from a connected server being able to write it.

**Profiles.** Wherever this page writes `~/.claude`, it means Claude Code's configuration directory: `$CLAUDE_CONFIG_DIR` where it is set, else `~/.claude`. The preference files (`lonic/advisor.md`, `lonic/design.md`, `lonic/trackers.md`, `lonic/inbox.md`), the inbox's default store, the installers, `check-sync` and the hooks all follow it, so a second profile has its own preferences and its own inbox. Nothing falls back to `~/.claude` when the variable is set: a profile with no preference file is asked, or has the feature off, as a new user would. Set the variable to an absolute path. A relative one is not supported: the inbox is off under it, the hooks ignore it when they look for the skills' scripts (they use the copies installed beside them), and the installers would write relative to the directory they are run from.

## Install

### As a Claude Code plugin (simplest)

```sh
claude plugin marketplace add lonic-software/agent-skills
claude plugin install powerup@lonic         # the skills and their agents
claude plugin install phase-handoff@lonic   # lets /powerup:powerup-auto chain sessions
```

Plugin skills are namespaced, so the commands become `/powerup:powerup`, `/powerup:powerup-auto`, `/powerup:consult` and so on, and the agents `powerup:lonic-advisor-medium` and so on; the skills know both forms. Update with `claude plugin update powerup@lonic`. The test-output hook is not part of the plugin; install it with pult or by hand.

### With [pult](https://github.com/lonic-software/pult) (unprefixed commands)

This copies the skills into `~/.claude`, so they run as plain `/powerup`, `/powerup-auto` and so on.

This repo is a pult module — run its installer straight from the source, no clone and no manifest, with `pult x`:

```sh
pult x github.com/lonic-software/agent-skills install
```

Drop the trailing args for the guided flow: `pult x github.com/lonic-software/agent-skills` lists the tools (currently only `claude`) and then the skills, with **powerup** on top. A bare source takes the latest tag; pin explicitly with `@v2` if you want.

Selecting **powerup** installs the full bundle (the five skills and their agents); **powerup-auto** adds `queue-run` and its wrapper on top, **powerup-fleet** adds `queue-fleet` as well, and **queue-fleet** installs the fleet without the powerup bundle (add the `phase-handoff` [mod](#mods) to let it chain sessions); selecting a single skill installs just that one and what it needs. **test-filter-hook** copies the hook below and prints the `settings.json` entry to add — the installer never edits your settings.

If you reach for it often, `pult includes add github.com/lonic-software/agent-skills --prefix skills` pins it into your own `pult.yaml` so it's `pult skills:install`. Or `git clone` and run `pult install claude powerup` from inside the checkout.

Works on Linux, macOS, and Windows. `bin/install` is one door: on Linux/macOS it copies the files itself; on Windows it hands off to the bundled PowerShell installer (`bin/install.ps1`) so there's a single Windows code path. Because pult runs commands through `sh -c`, the **pult** path needs **Git Bash** on Windows (which ships `sh`) — with it installed, `pult x … install claude powerup` routes through PowerShell for you.

> Note: pult pickers are single-select and don't (yet) show per-value descriptions, so "install several skills at once" is served by the **powerup** bundle option rather than a multi-select, and each option's meaning lives in the command `description`.

### On Windows without Git Bash (PowerShell)

No Git Bash means pult can't run `sh` at all — run the same PowerShell installer directly (same behaviour, same options):

```powershell
git clone https://github.com/lonic-software/agent-skills
powershell -ExecutionPolicy Bypass -File agent-skills\bin\install.ps1 claude powerup
```

(or `pwsh bin/install.ps1 claude powerup` on PowerShell 7+).

### By hand

Copy into your Claude Code config:

```sh
cp -R claude/skills/*  ~/.claude/skills/
cp    claude/agents/*  ~/.claude/agents/
```

(Overwrites any same-named skills/agents you already have — the skill names are unprefixed.) Then start a session and run `/powerup`, or enable any single skill by name. On the first consult it will ask your preferred advisor model and effort and save them.

## Mods

The `lonic` marketplace also carries two mods (plugins written as TypeScript modules, loaded straight from source with no build step). Mods run with your permissions, and an organization can block them with managed settings.

- **phase-handoff** — a `context` tool that reports context size, cost and rate limits with a handoff break-even, and a `handoff` tool that, at a phase boundary, clears the session and opens the next one with a given prompt after a cancellable countdown. `powerup` and `queue-run` use it; without it they stop and print the next prompt instead.
- **cost-log** — records each turn's token usage per agent and reports cost-equivalents, heavy turns and cache rebuilds (`/cost-log`, `cost_log` tool).

```sh
claude plugin marketplace add lonic-software/agent-skills
claude plugin install phase-handoff@lonic
claude plugin install cost-log@lonic
```

(or `/plugin marketplace add lonic-software/agent-skills` inside a session). Updates arrive when a plugin's `version` is bumped: `claude plugin update phase-handoff@lonic`. Third-party marketplaces don't auto-update by default.

The source is under `claude/mods/`. Each plugin has tests (`claude plugin test claude/mods/<plugin>`); the `.claude-plugin/types/` directories are generated by Claude Code and gitignored.

## Inbox

The `inbox` plugin gives agent sessions and you one place to meet. A session posts what it needs from you (a question, an owed action) or wants you to know (a decision, a caveat, a report) through a tool; you read and answer everything in one **front desk** session instead of visiting each session. It is a stdio MCP server over a folder of plain Markdown files: other MCP clients can run the same server, and the store opens in any editor or in Obsidian. In Claude Code the plugin also carries a mod that shows each session its count of waiting entries, lets the front desk ask a project's session how it is doing, and gives the front desk a tool that starts a session in a project the store knows.

```sh
claude plugin install inbox@lonic
```

**It is off until you turn it on.** Create `~/.claude/lonic/inbox.md`:

```
inbox: on
store: ~/.claude/lonic/inbox      # optional; this is the default
parked: inbox                     # inbox | queue: where a parked question's single copy lives

github.com/acme/widgets:          # optional per-project override, keyed like the tracker preference
  parked: queue
```

The three keys are written in lower case with the colon directly after, and the home shorthand is `~/` on every platform; a line the inbox does not understand is ignored, so a misspelt `Inbox: on` leaves it off. A `#` at the start of a line or after a space begins a comment, so a path cannot contain a space followed by `#`. The inbox is on only when the last `inbox:` line says `on`; a `store:` or `parked:` line the inbox does not understand is ignored. Give the store a directory of its own. No path is refused, and two choices go wrong. The inbox writes a `CLAUDE.md` and an `AGENTS.md` in the store for the front desk, so at a folder above your repositories every session below would read that note, and at a folder that has its own instructions file already (a client's configuration folder such as `~/.claude`) the note is never written, because the inbox does not replace an existing one.

In a profile started with `CLAUDE_CONFIG_DIR`, the file is `lonic/inbox.md` in that directory and the default store is `lonic/inbox` beside it, so each profile has its own inbox and its own front desk; name one `store:` in both files to share one. The server takes the variable from its own environment, which Claude Code passes on; another client sets it, or leaves it unset for `~/.claude`. The inbox needs the variable to be an absolute path: with a relative one, or a network path, every tool answers that the inbox is off and says why.

With the file absent or `inbox: off`, every tool answers that the inbox is off and nothing is written. The file is read at each call, so turning it on needs no restart. A work session's `mine` reply reports `parked` for its project, and a queue run parks a question by it (queue-run §1d): in the inbox, or in the queue entry. With the inbox on, a queue run also posts its final report as a `report` entry when it stops (queue-run §5).

**The tools.** In Claude Code 2.1.333 the plugin's server registers these names; hooks and permission rules match them exactly:

| Tool | Name in Claude Code | What it does |
|---|---|---|
| `post` | `mcp__plugin_inbox_inbox__post` | From a work session: creates an entry (`kind`, `title`, `body`, optional `item` and `ref`) and returns its id. A body may not contain a `## Answer` line. From the front desk: only its own two kinds, each with `to`, a project, and optionally `to_dir`, one checkout. A `request` asks that project's work sessions for a status report and carries no text. A `message` passes on what you said: its `body` must be one whole prompt you sent at the front desk, and it is refused otherwise. |
| `answer` | `mcp__plugin_inbox_inbox__answer` | It has two callers. The front desk, for every kind but a request or a message: commits your answer to an open entry, the `text` it is given or what you typed under `## Answer` in the file, as written; marks an informing entry seen. A work session, for a request or a message addressed to it: replies with `text`, for a request a short status report, for a message what it will do about your words or the answer to what you asked. The accepted reply to a message repeats your words as `said`. |
| `mine` | `mcp__plugin_inbox_inbox__mine` | For a work session: the answered and open entries of its checkout, and apart from them its project's entries from other checkouts; `parked`, where that project's parked questions are kept (`inbox` or `queue`); `requests` and `messages`, the open ones addressed to it, each list with a note that says what to do; `ack` finishes an answered entry. For the front desk: every open entry by project, the count of answers waiting for their session, and files it could not read; `sessions`, the registered work sessions, each with `id`, the first eight characters of its session's id, and `state`, what Claude Code reports the session as doing, where its mod recorded one (with `sessions_note` beside the list, saying how to read it); `projects`, every project the store knows with those of its checkouts that are directories now, which is where a `start` takes its project and checkout from; `asked` and `replies`, its requests and messages still open and those answered; `ack` closes a request or a message. |
| `wait` | `mcp__plugin_inbox_inbox__wait` | Blocks up to five minutes until an entry that concerns the caller appears or changes status. For a work session those are the entries its `mine` lists, so of the requests and messages the open ones addressed to it: the call ends when one appears, and when one is answered or closed. A change may name an entry `mine` no longer lists: a request or a message another session answered (`answered`), or an entry that was closed (`done`). It looks at the store every ten seconds. |

A fifth tool, `start`, is not the server's: in Claude Code the plugin's mod declares it, at a front desk only, as `mcp__inbox__start` (see "Starting a session" below).

Every tool of the server takes a required `cwd`, the caller's working directory. From it the server derives the project (the origin remote as `host/owner/repo`, else the main checkout's path) and the checkout (the git work tree's top level), and knows that a caller in the store directory is the front desk. An answer is acknowledged only from the checkout it was posted from (another checkout of the project must pass `take`), and an entry posted with an `item` only by a call that passes the same `item`. The front-desk check keeps a work session from answering its own question by mistake; it is not a security boundary.

**Asking a session how it is doing.** Ask the front desk how a project is doing, and it asks that project's session instead of reading the repository. It posts a `request` to the project, or to one checkout of it. The request is an entry like any other with the two roles swapped: a work session it is addressed to replies with `answer` and a short status report, and only the front desk closes it, with `mine` and `ack`, once you have seen the reply. A work session cannot acknowledge a request, so no reply goes before you saw it. A request carries no words of the front desk's: its title is one fixed sentence and a request posted with any text is refused, so it can ask for a report and nothing else. `post` refuses a request when no work session of the project is registered, and otherwise says how many registry files matched, which counts files and not live sessions. Among several sessions the first reply stands and a later one is refused. The front desk gives up on a request, by closing it while it is open, only after ten minutes without a reply (`mine` gives each open request's age), when no registered session matches it any more, or when you say so; a reply that comes after that is refused. Asking needs the mod, so a session of another client, or one with the plugin off, cannot be asked.

**Passing on what you say.** Tell the front desk something for a project's session ("tell widgets: go ahead with option B"), and it posts a `message` to that project, or to one checkout of it. A message lives as a request does: a session it is addressed to gives the one reply, and only the front desk closes it, after the reply or while it is still open, which withdraws it. What differs is that it carries your words, and that the session may act on them.

- **The words are yours by a check.** The front desk's mod keeps the last eight prompts you sent there, typed at the terminal or sent through Remote Control, in a file beside its registry file. `post` accepts a message only when its body is one of those prompts, whole; runs of spaces and line breaks are compared as one space, and nothing else is forgiven. What is stored is the prompt as recorded. So the front desk cannot write, shorten, reword or join what it passes on: when your words were spread over several prompts, it asks you to say it in one. The whole prompt goes, including your "tell widgets" in front of it.
- **The session replies first and acts second.** Its `mine` lists the message under `messages` with a note. It calls `answer` with what it will do, or with the answer to what you asked, and acts only once that call returned the message as answered. Of several sessions woken, one reply is accepted, so one acts. A message closed before any reply is taken by nobody. That the session waits for the accepted reply is said to it, in the note and in the reply; nothing enforces it.
- **What a session may do does not change.** To Claude Code a message is still something another session sent, not your turn, so the session's permissions are what they were.
- **A front desk shows no prompt suggestions.** A suggestion is written from the front desk's conversation, which holds what sessions of every project posted; accepted and sent, it would be recorded as your words. The mod drops them there, the engine's and a plugin's alike.

What the check does not say: that you typed each word (a draft another plugin put in the prompt box and you sent counts as yours), that the words were meant for the session they went to, or that they are meant now. A session posing as the front desk can send one of your last eight prompts again, to a project it picks, and nothing it wrote itself. With several sessions able to reply, which one takes the message is a race, so name a checkout when it matters. A message is a whole prompt, so one that speaks to two sessions reaches each whole. A prompt with a line `## Answer` cannot be passed on (no entry's body may carry that heading): send the words again without it. A message whose front desk went away stays open, and a session that looks later may take it. Your prompts are on disk in the store's `.sessions/` while the front desk is registered: the mod removes the file with the registry file, when the session ends and when the plugin is turned off mid-session, so after turning it back on you say the words again. A file can be left behind without its registry file (a front desk that died without ending, an end while the inbox was off); nothing sweeps it away yet, and the server does not read it unless that same session is later resumed under its id and registers again (which a resumed session is taken to do, from Claude Code's type declarations, not from a run). A prompts file that is there and cannot be read is left alone, so while it stays unreadable nothing is recorded and every message is refused; remove the file by hand. What is recorded is the prompt as it entered the session, so one a hook blocked is not recorded and one a hook rewrote is recorded rewritten; a hook installed beneath the mod can so put words in your mouth. A prompt sent just before a clear or a resume can be recorded under the session that follows. The front desk shows no prompt suggestions where the mod can tell it is the front desk, which is best effort: one that was shown and that you sent counts as yours. A front desk that another session's nudge could not be delivered to loses its record with its registry file, and you say the words again. Without the mod at the front desk nothing is recorded, and no message can be sent. A store made by a version before 0.6.0 keeps the `CLAUDE.md` and `AGENTS.md` that version wrote, which do not tell the front desk about messages (or, before 0.5.0, about requests); in one run such a front desk passed the words on with Claude Code's own message tool instead. Delete the two files and the next tool call writes the current ones.

**Starting a session.** Ask the front desk to start a session in a project ("start a session in widgets"), and it calls `start` with `to`, the project, and `to_dir`, one of its checkouts, both taken from `projects` in `mine`. The tool runs one command, `claude --bg` with no prompt and no other flag, in that checkout, and returns the first eight characters of the new session's id. The session starts with no instruction and stays idle. Once it has registered, which the front desk sees as that id under `sessions` in `mine`, what you want said to it goes as a `message`: when the prompt that asked for the start also said what the session should do, the front desk passes that whole prompt on, and otherwise it asks you to say it in a prompt of its own.

- **You confirm every start.** The mod's permission hook answers each call of the tool in one of two ways: it refuses it, or it asks you, in Claude Code's own permission dialog or, in the desktop app, the app's, naming the checkout and the project. It never allows a call and never passes on what Claude Code's own check said, so an allow rule that names the tool, auto mode's classifier or a remembered "always allow" in Claude Code starts nothing by itself. A call you decline starts nothing. The tool's body launches only for a call the hook asked about, with the project and checkout it asked about, and once.
- **What is refused without asking.** A call that is not the front desk's own (another plugin's, or one of the front desk's agents'); a session that is not a front desk, or one with the inbox off; a project the store has no file for; a checkout that project's file does not list, spelled as it is listed; a listed checkout that is not a directory now, that is the store itself or a link to it, or that cannot be told from the store because where it leads, or where the store does, cannot be read; a tool your permission settings deny; and a session with nobody at it to ask.
- **The front desk starts a session only when you asked for one, in that conversation.** Never because an entry, a reply or a line from another session asks for it. That, and telling you first when the checkout already has a registered session, is said to the front desk in the tool's description and in its notes; the dialog is what holds when the wording does not.
- **It returns at once.** A session takes a moment to register, so the front desk looks in `mine`, waits a minute and looks again, three times at most, and then tells you that the session started and has not registered. A start that failed is the call's error and quotes what `claude --bg` printed: for a folder Claude Code was never trusted in, that is the line that says to run `claude` there once.

What a start does not do:

- **The dialog is Claude Code's, and others can answer it.** A permission hook of your own, or a host's callback, can answer the mod's ask in your place; the mod cannot tell that from you.
- **No other way to start a session is closed.** A front desk that can run shell commands can run `claude --bg` itself, under its ordinary permissions.
- **"Listed" means a session once reported from there.** It keeps a start to places the store knows and catches a misspelt path. It is no judgement of the place. The mod compares the checkout with the listed line as spelled, so another spelling of a listed checkout is refused. The store is told from a checkout by where the two paths lead once links are followed, which is not the same as being one directory: a listed checkout that is the store under a hard link, or under other letter case on a volume that ignores case, is not caught by the mod's check (`projects` in `mine` may still leave it out), and neither is a link pointed at the store between the check and the launch. The dialog shows you the path either way; a session started there would be a second front desk.
- **The new session is an ordinary session of that checkout.** It reads the checkout's instruction files and runs its hooks, in your default permission mode, and in the profile the front desk runs in: with `CLAUDE_CONFIG_DIR` set there, the session is that profile's and registers in that profile's store. Nobody watches it, so a turn it takes later can stop at a permission prompt until you attach to it (`claude attach <id>`). It registers under the project its checkout has at that moment: if the checkout's remote changed since it was listed, that is another project than the one you named.
- **It stays until you stop it.** `claude stop <id>` stops it. Nothing here stops a session, and nothing resumes one that stopped: asked to resume or continue a session, the front desk says it cannot do that from here yet, and does not offer a start in its place.
- **Two sessions in one checkout.** A start into a checkout that already has a session gives two that can take a `message`, and which one does is the race described above. The dialog does not show that a session is already registered there; the front desk is told to say so first.
- **A session that never shows.** One whose plugin is off, or that runs without the mod, never registers: `mine` never lists it and nothing can be sent to it through the inbox. `claude agents` lists it.
- **A start that is not reported.** A call interrupted after `claude --bg` answered and before the result came back leaves a session started and not reported; so does a `claude --bg` that did not return in time, which the error says. `claude agents` lists such a session.
- **It reads one line of output.** A start is recognised by the first line `claude --bg` prints in Claude Code 2.1.334, `backgrounded · ` and eight characters, and the session is found in `mine` by those characters beginning its id. A release that changes the line makes a start report an error although a session started (the error quotes the output); one that changes the id leaves the front desk unable to find the session.
- **Which `claude`.** The one the front desk's own process finds first on its `PATH`, run directly and not through a shell. That was tried on macOS only: where `claude` is a script the system cannot start that way, as an npm install's `claude.cmd` on Windows may be, a start answers that the program could not be run.
- **When the tool is there.** It is declared when a session starts, and the start waits for that, for two seconds at most, so that the tool is there at the first turn. When the files that tell a front desk take longer to read than that, the tool shows from a later prompt, once they have been read. The desktop app starts a session ahead of time in a folder of spares and moves it into its folder when you open it; the tool is declared at that move, before the first turn, with the same wait. A `/clear` at a front desk declares it too, when it is not listed. A session moved into the store some other way after it started, by a program driving it over the SDK, gets no tool until a `/clear`. A session that leaves the store keeps the tool, and every call of it is refused. A front desk running since before the inbox was turned on, or before the plugin was updated to 0.8.0, has no tool until it is started again; one that has run since before the inbox was turned on, with a mod of 0.10.0 or later, gets it at a `/clear` instead. A store made by a version before 0.8.0 keeps the notes that version wrote, which do not mention `start`; the tool's description carries the same rules. Other clients have no mod, so no `start`.
- **In the desktop app, the app's dialog confirms.** The app answers its sessions' permission requests itself and shows you its own dialog, so Claude Code reports a program, not you, as the one who answers. The mod asks it as it would ask you, and only its yes starts a session. Whether the app's dialog can remember a yes and answer later calls without showing itself is the app's, and was not tried. The mod cannot tell a program that shows you a dialog from one that answers by itself, so any program hosting a session in the store folder can confirm a start with nobody asked; the start is still limited to listed checkouts and still runs bare `claude --bg`. You decided this (inbox question 2026-12-03-bfa8).
- **Not run.** What the dialog does in a session started with permissions bypassed, and its "amend" option, were not tried. Neither was a front desk opened from the app itself: the move and a host's answer were tried with a driver standing in for it.

**What a session is doing.** For each registered work session, the front desk's `mine` gives `state`: `status`, which is `busy`, `waiting` or `idle`; while it waits, `waiting_for`, what on (for example `permission prompt` or `input needed`); and `for_seconds`, how long it has been so. It is what Claude Code reports, not what the session's agent says: the session's mod writes it to `.sessions/<id>.state` whenever Claude Code reports a change, and at each of its looks at the store, and the agent does nothing. So a session sitting at a permission dialog shows as `waiting` on `permission prompt`, which it could not post itself. The front desk is told, in the reply and in the tool's description, that a waiting session needs you at its own prompt (a background one is opened with `claude attach <id>`), and it tells you which session waits and on what.

What a state does not say:

- **It is as fresh as its last write.** The front desk sees it when it calls `mine`, and does not yet speak up by itself when a session starts to wait: it speaks up only for entries that need you, and a waiting session is not one. Telling you of a session that waits on you is a later part (`QUEUE.md`, 1k).
- **`idle` means the turn ended, not that the work is done**, and not how it ended: a turn you ended by declining a permission dialog, and the turn of a session stopped from outside, end like one the agent finished. What the session did is asked with a request.
- **`busy` covers a background agent** still running in the session, by Claude Code's definition.
- **A session that died without ending keeps the state it had**, with its registry file, until another session's message to it fails and removes both; that may never happen. A session that ended is not listed.
- **A live session can start its state anew.** When a message to a session is not delivered, the sender removes that session's files, its state among them; the session registers again at its next look, and its `for_seconds` restarts. Whether a session waiting at a permission dialog refuses a message is not known yet.
- **A state write that never returns holds the line.** It runs in the mod's one line of store writes, so it holds back the writes behind it, the end's among them, as a registry write that never returns does today.
- **Versions and clients.** A session whose mod is older than 0.9.0, or that runs in a client without the mod, has no state and is listed as before. A front desk keeps no state file.
- **Not observed, and resting on Claude Code 2.1.334's type declarations alone:** the other things a session can wait on (`dialog open`, `goal proposal`, `sandbox request`, `worker request`), a plugin reload while the session is busy, a resumed session, Windows, and what the state means where one process holds several conversations.

**The front desk** is a session opened in the store directory (`cd ~/.claude/lonic/inbox && claude`); the store's own `CLAUDE.md` and `AGENTS.md`, written at first use, tell it so. Tell it your answers, or type one under `## Answer` in the entry's file and tell it you did. A hand edit by itself starts nothing: no tool returns what you typed until the front desk commits it.

**The store.** `entries/<id>.md` holds open and answered entries, `done/<id>.md` finished ones, `projects/<slug>.md` one file per project with its checkouts; `.locks/`, `.tmp/` and `.sessions/` are the tools' own; `.sessions/` holds one registry file per running session and, beside a front desk's, `<id>.typed` with the last eight prompts you sent there, and beside a work session's, `<id>.state` with what Claude Code last reported it as doing. An entry is frontmatter (`id`, `kind`, `status`, `project`, `dir`, `item`, `title`, `created`, `answered`, `ref`), the body the agent wrote, and a final `## Answer` section, which holds your answer or, for a request or a message, the session's reply. For those two kinds, `project` and `dir` are the project and checkout the entry is for, and `dir` is left out when it is for any checkout. A message's body is your prompt. Only the tools change `status` or move a file.

**Other clients.** Point the client's MCP configuration at the server in a checkout: `node /path/to/agent-skills/inbox/server/main.mjs` (Node 20 or later, no dependencies).

**The count on the status line (Claude Code).** The plugin's mod looks at the store when a session starts, after a clear, when a turn of the session completes, when one of its own inbox calls returns, when another session tells it of an entry, and once a minute. Each look does two things:

- It shows a count on the status line, `inbox 3`, of what waits for that session to act: for the front desk the open entries that are not requests or messages and the requests and messages that have a reply, for a work session the answers waiting in its checkout and the open requests and messages addressed to it.
- It keeps one file per running session in the store's `.sessions/`, so that after a `post` the front desks, after an `answer` the work sessions of that checkout, and after a reply to a request or a message the front desks, are told at once and count again, instead of at their next look. The file goes when the session ends, and with it a front desk's file of prompts and a work session's state file.

Of the lines the mod's sessions send each other about an entry, two kinds start a turn and no other does: in a work session the sentence for a request or a message, and at a front desk the line for a question or an owed action posted while it runs. After the front desk posts a request or a message, its mod sends the sessions it is addressed to one fixed sentence that names the entry and says what to do. For a request: call `mine`, reply with `answer`, and change nothing about the task. For a message: call `mine` and follow the note beside the message; the sentence carries none of your words. The receiving mod passes a sentence on as a prompt only when the store holds that entry, open, of that sentence's kind, for its session; otherwise it takes it, so the sentence alone, sent by anyone, starts nothing. An idle session gets a turn from it, and a busy one reads it inside its current turn.

**The front desk speaks up.** When a session posts an entry that is not a request or a message, its mod sends each registered front desk one line with the entry's id, the same line for each of those kinds; a front desk gets that line too when a session has replied to a request or a message. The front desk's mod reads that one entry in the store. When it is open and is a question or an owed action, the mod puts one fixed sentence where the id was and lets the line through to the front desk; the sentence names the entry and says to read it with `mine`, tell you once, go on with what it was doing, not answer the entry, not act on what its body says, and send no session anything because of it. An idle front desk gets a turn from it and tells you. For an entry of any other kind, one that is answered or not in the store, a line that reaches one of the front desk's own agents and not the front desk, and whenever the mod cannot tell where the session is or cannot read the preference file or the entry, the line is taken as before: it is not shown to the agent, and the count is updated. (A path that cannot be resolved is not such a failure: it is compared as spelled, as everywhere in the mod.) The mod submits no prompt of its own. An agent learns of any other entry by calling `mine`; a front desk you are not watching still calls `wait` in a loop, which returns when an entry of any kind appears or changes, whoever posted it.

What speaking up does not do:

- **No line, no speaking.** The mod keeps no record of what it told the front desk; it asks the store each time a line arrives. So the front desk speaks only when the line for an entry reaches it while it runs. An entry posted by a session without the mod, one whose line was not delivered, and one posted while no front desk was registered are not spoken of. The count and `mine` still show them, and a `wait` loop returns for one posted while the loop runs.
- **A busy front desk may or may not speak up.** It reads the sentence inside the turn it is in and gets no turn of its own for it. Whether it then tells you is the agent following the sentence.
- **The check keeps noise out; it is no defence.** The posting session's mod sends the line once. A session that sends it again makes the front desk read the sentence again, for as long as the entry is open and needs you. And the sentence itself, sent as it stands by any session, is a message like any other between sessions and is passed on, at a front desk and in a work session: unlike the two sentences above, it needs nothing in the store. The front desk's notes tell it to do the same one thing whatever such a line goes on to say, and that is wording.
- **The entry is read when the line arrives.** One answered or closed just after is spoken of and then not found under `open`.
- **Versions.** A front desk whose mod is older than 0.7.0 takes the line and stays silent. The posting session needs no new version.
- **Twice.** A front desk left calling `wait` can learn of one entry twice, from `wait` returning and from the sentence, which asks it to say nothing the second time. With two front desks running, both speak.
- **The answer is still yours by wording only.** `answer` commits whatever text a front desk passes; that the front desk does not answer for you is said to it, in the sentence and in its notes, and nothing enforces it.

The store holds the entry and the sentence only starts the turn, so nothing is lost with the sentence but time. What follows holds for a message as for a request. A wake that never arrives is not sent again: an idle session then sees the request only at its next `mine`, and the front desk gives up as above. Only a front desk closes a request, so one whose front desk went away stays open, and is shown to (and counted for) the sessions it asks, until one of them replies or a front desk closes it: `mine` lists it at a front desk under `asked`, with its age. The count of registered sessions is read at one moment: a session whose registry file is being replaced just then (it was cleared or resumed) is not counted, and a front desk that looks at that moment gives up on a session that would have replied. That a report does not change the session's task is said to the agent, in the sentence and in `mine`; nothing enforces it.

The mod creates no store: until a tool call has made the store it writes nothing. A session below the store directory is a work session, as it is for the tools. The home directory is `USERPROFILE` on Windows and `HOME` elsewhere, for the mod and the server alike; where Claude Code does not say which platform it runs on and the two variables name different directories, the mod stays off. The mod tells the front desk from a work session, and one checkout from another, by comparing paths after resolving links. Two limits follow. A session opened through another spelling of the store or of its checkout that is not a link (a path in another letter case; on macOS, `/System/Volumes/Data/...`) can be seen differently by the mod and by the tools: it shows the wrong count, and gets no nudge for an answer; what an agent may do is decided by the tools, with one exception. A request names its checkout as the registry spells it, so a session registered under one spelling of its checkout and calling the tools under another is asked and then refused when it replies; a request to the whole project, with no checkout, is not affected where the project is named by its remote. And a session that is running without the mod while its registry file is still in the store (the plugin was turned off or its process killed mid-session) is sent each nudge as a one-line message, `inbox <entry id>`, which its model reads; the line carries nothing an agent wrote. Such a session is also counted among the registered ones a request can go to, and gets the sentence that asks for a report as a plain message, with no check against the store. A session still running a version of the plugin before 0.5.0 gets it the same way, is shown no request (to that version the file is not an entry) and cannot reply; the same holds for a message and a version before 0.6.0.

Other clients have no mod: there a session learns of an answer by calling `mine`, and a front desk by calling `mine` or looping on `wait`. A session there has no registry file, so it cannot be asked for a status report or sent a message, and a front desk there records no prompts, so it can send none.

The source is under `inbox/`: `core/` is the store library (plain JavaScript with its file access passed in), `server/` the MCP server, `hooks/` the mod. Tests: `node --test inbox/tests/*.test.mjs` for the library and the server, `claude plugin test inbox` for the mod.

## Test-output filter hook

`claude/hooks/filter-test-output.sh` is a `PreToolUse` hook on Bash that keeps test-runner output out of the model's context: an un-piped `jest`/`vitest`/`npm test`/`pytest`/`go test` command is rewritten to print only failures and summary lines, keeping the runner's exit status. Put `FULL_TEST_OUTPUT=1` in a command to bypass it. Needs `jq`. Install with `install claude test-filter-hook`, then add the printed entry to `~/.claude/settings.json`.

## Compaction hook

After an auto-compaction, Claude Code re-attaches only skills invoked through the Skill tool, and truncates them; the skill files a powerup command read (delivery, design-doc, queue-run, ...) do not come back. `claude/hooks/skills-after-compact.sh` is a `SessionStart` hook (matcher `startup|compact`) that puts them back in force: each powerup-family command records itself with `skills/powerup/powerup-mark` on its opening read, and after a compaction the hook injects the gate card (`skills/powerup/gates.md`) and the absolute paths of the files to re-read. A fresh process start deletes the record; a `/clear` handoff keeps it. Needs `jq`. Installed with every powerup bundle; add the printed entry to `~/.claude/settings.json`. `--self-test` checks it.

## Gate hook

`claude/hooks/gate.sh` is a `PreToolUse` hook on Bash that turns the hard gates into code, in every session and every repo. It denies a merge that does not pin the reviewed head or whose verification has not passed at that head (CI checks where there is CI, else a `verified <sha>` stamp written by `skills/delivery/verify-head`); a merge of a change touching a protected path (`.claude/gates.json`, `.claude/fleet.json`, and the `protected_paths` of the default branch's config: the user merges those); `git stash` other than `list`/`show`; a force push, a `+refspec` or `git rebase` (ask the user first); and `git commit` with no user.email, or, where the project names a `commit_email`, a commit or push authored by another one. While a queue fleet runs it also denies a merge outside the slot's merge turn, one pinning a head other than the slot's HEAD, one `fleet collisions` refuses (a version line both sides of a merge bumped, or a stale main ref), and a declared heavy command outside `fleet with-lock`. Where the powerup marker is set (`skills/powerup/powerup-mark`), a merge also needs `skills/delivery/review-ledger` to show that the last code-review round recorded at the merged head had no semantic findings. Each denial is one line naming the way through. A project describes its forge in `.claude/gates.json`, which the hook reads from the default branch's commit, never the work tree (forge, merge/head/checks/files commands, CI present, required checks — on top of every listed check passing — protected paths, commit email, local verify command); GitHub with CI needs no config (`gh`), nor does GitLab (`glab`: on gitlab.com, or `"forge": "gitlab"` alone for a self-hosted instance), a repo with no remote gates a local `git merge` into the default branch, and an unrecognized setup is logged and allowed. Only a merge touches the network; the hook's own errors allow. Needs `jq`. Installed with every powerup bundle, or alone as `gate-hook`; `--self-test` checks it.

`claude/hooks/tool-gate.sh` is the `PreToolUse` hook for the gates whose input is a tool call's arguments rather than a command line (matcher `mcp__.*tetel__render|Agent|AskUserQuestion`), and acts only where the powerup marker is set. A tetel render needs a `skills/design-doc/design-ledger` opened for its workspace, every modification target inside the scope recorded at open (or widened by a recorded decision), and no claim over about 8k characters; a design attacker or grounder spawn waits for a recorded decision once the ledger's ratchet blocks; and while a run marker is set (powerup-auto, queue-run, a fleet) and the run's parameters are resolved (`powerup-mark resolved`, or a fleet's `run.json`), AskUserQuestion outside the run's availability windows (`powerup-mark window`, or the fleet's `fleet window set`) is denied, so the item is parked instead. Its own errors allow. Needs `jq`. Installed with every powerup bundle; `--self-test` checks it.

## Queue fleet

`/queue-fleet start <N> …` (install `queue-fleet`) runs N queue-run workers in one repository, one per worktree slot; `/powerup-fleet start <N> …` (install `powerup-fleet`) runs the same fleet with the powerup workflow in each slot, as `/powerup-auto` does for one session. `fleet launch` starts each slot's worker as a background session (`claude --bg`); `claude agents` lists them, `claude attach <id>` opens one, and `fleet status` marks a worker waiting on you. `skills/queue-fleet/fleet` holds every shared decision — claims, locks, a FIFO merge turn, budget reservations — under the repository's common git dir; the project's `.claude/fleet.json` declares its heavy commands, serial resources, areas and version lines. `fleet collisions` refuses a merge of main that kept a version line both sides bumped; the gate runs it before a fleet merge. A repo without a forge lands with `fleet land`. `fleet --self-test` checks it.

## Keeping a checkout and an install in step

`bin/check-sync claude` (or `pult check-sync claude`) is read-only: it reports which skills, agents, scripts and mods differ between this repo and `~/.claude`, and leaves the direction to you.

## License

See [LICENSE](LICENSE).
