---
description: Queue run — work through a project's queue unattended, one item per session, handing off to a fresh session at each item boundary and stopping once weekly usage reaches a threshold the user sets for this run. Works on any repo. Args may carry the stop threshold, the queue location, merge authority and when the user is available to answer questions (availability windows), e.g. `/queue-run stop at 60%`. User-invoked only.
disable-model-invocation: true
---

# Queue run

Work the project's queue one item at a time. Each session finishes **one** item, then hands the next
one to a fresh session, until the weekly-usage threshold is reached or the queue runs out.

This skill only owns the *chain*: finding the queue, the stop rule, and the handoff. How an item is
actually done (design first or not, review tier, PR cadence, commit style) comes from the project's
own CLAUDE.md, memory and any other active skills. Follow those inside each item.

Run alone (`/queue-run`, no powerup wrapper), record it for compaction recovery on the first read:
`${CLAUDE_SKILL_DIR}/../powerup/powerup-mark set queue-run` (where powerup is installed; skip it
otherwise). A wrapper that sent you here has already recorded its own name. Each session's opening
read refreshes it the same way.

## 1. Resolve the run parameters (first session only)

A session started by a handoff gets every parameter of this section in its prompt. In that case, do
not ask again. When `powerup-mark show` lacks the prompt's availability windows (a fresh process
clears the record), record them first, one `powerup-mark window "<rule>"` per rule; then run
`${CLAUDE_SKILL_DIR}/../powerup/powerup-mark resolved` and go straight to §2.

Otherwise, resolve them from the user's prompt, and ask only for what is missing (availability
windows, §1d, are the exception: never asked for). Put every missing question into **one**
AskUserQuestion call.

**a. Stop threshold — always required, never assumed.** This is the weekly usage level, as a
percentage of the weekly limit, at which the chain stops. The user's level changes from day to day,
so do not reuse a value from memory, an earlier run, or a default. If the prompt doesn't state one,
ask, and include the current weekly usage in the question (read it with the `context` tool, see §3).
- An absolute value like "stop at 60%" is used as given.
- A relative value like "spend 10%" or "+10%" is converted once, now, to an absolute value: current
  usage plus N. From then on, only the absolute value is carried forward.
- If current usage is already at or above the threshold, say so and stop. Do not start an item.

**b. The queue.** Look, in this order:
1. The user's prompt.
2. Memory and CLAUDE.md, for a named queue, roadmap or backlog (a doc URL, a file, a board, a label).
3. The repo: files such as `QUEUE*`, `ROADMAP*`, `TODO*`, `BACKLOG*`, or `docs/` equivalents with an
   ordered, tickable list.
4. The tracker the project uses (GitHub issues/milestones/project board, Jira, etc.), if memory or
   CLAUDE.md points at one.

Use the queue without asking only when exactly **one** clear candidate exists and it has an
unambiguous order. If there is none, or several plausible ones, or one with no clear "next", ask the
user and offer the candidates you found. Record the answer as a precise locator (URL, path plus
section, or query) that a fresh session can open without searching.

**c. Merge authority.** Use the prompt or memory if either states it. Otherwise, ask in the same
question round. Recommended option: "merge once review has converged and every CI check on the
current head is green". Alternatives: "open PRs, never merge" (then the chain moves on to items that
don't depend on the unmerged PR, and lists the open PRs at the end), or "ask each time" (this ends the
chain at each merge point, so warn that it is effectively not unattended).

**d. Availability windows — optional, never asked for.** The user may say when they can answer
questions during this run, at the start or at any point later, to any session of it: "until 23:00 Budapest", "9–17 on weekdays, Europe/Budapest". Record each
as a rule plus an IANA time zone (a one-off end time becomes an absolute date and time), and carry it
forward (§4). No window stated means the user is away for the whole run. Record each one where the
hook reads it, as soon as the user says it, replacing what was recorded:
`${CLAUDE_SKILL_DIR}/../powerup/powerup-mark window "<rule>"` (after `window --clear`; its header
gives the form, e.g. `weekdays 09:00-17:00 Europe/Budapest` or `until 2026-11-20 23:00
Europe/Budapest`) in a solo run, after the opening `powerup-mark set`; in a fleet,
`fleet window set "<rules>"` (or `fleet window clear` when they say they are leaving), which every
slot reads.
`powerup-mark in-window` says whether now is inside one, and the `tool-gate.sh` hook denies
AskUserQuestion outside them. Whenever a rule below depends on the time, read it with that command
or `TZ=<zone> date`; you have no clock.

- **Inside a window**, a question for the user does not end the chain. Notify (*Getting the user's
  attention*), ask with AskUserQuestion, and continue on the answer. This covers a decision
  mid-item, an "ask first" row reached in the queue, a parked row whose question is in its queue
  entry (a `Q:` mark, below), and the asks of *Decision authority*; the answer
  authorizes only what it names. A question that arises inside a window is asked here and not also
  posted to the inbox. Write the answer into the queue entry before going on, so no later
  session asks it again. Each question is asked once per run: a "no" or "not now" stands for the
  rest of the run and joins the handoff's standing exclusions. AskUserQuestion has no timeout, so
  near a window's end prefer parking (below) over a question that may still be pending when it
  closes; that park follows the parking rule like any other.
- **Outside every window, nothing waits on the user.** An item that needs a decision is **parked**:
  brought to resumable state (§2), its queue entry marked, and the user notified once. The question
  has one copy, and the mark says where it is, so a later reader never consults the preference:
  - `blocked on user — Q: <the question in full> — ask: "<the ask-list bullet of Decision
    authority, quoted>" — not agent: <one line on why the nearest agent-list bullet's text does not
    apply>`: the queue entry is the question's only copy.
  - `blocked on user — inbox: <id> — ask: "<the same>" — not agent: <the same>`: the inbox entry
    `<id>` is the only copy. The mark points at it and holds no question text.

  A `Q:` mark that is missing the `ask:` or the `not agent:` field is not a park: whichever
  session reads it decides the question, records the decision, and clears the mark. An `inbox:`
  mark is different (last bullet here). The queue entry, or the inbox entry its mark names, is the
  question's only copy (§4). Parking is an item boundary: go to §2 step 6. The next
  session takes the next item that is not blocked on the user.
- **Where the question goes is chosen once, at parking.** Bring the item to resumable state, then,
  when the inbox tools are listed (loading them if they are deferred), call `mine` with your
  directory. The reply of that call decides, not an earlier one: the question goes to the inbox
  only when it said `inbox: 'on'` and `parked: 'inbox'`. In every other case it stays in the queue
  entry, as the `Q:` mark: the inbox off, no inbox tool, `parked: 'queue'`, a reply with no
  `parked` field, or a `post` that is refused and cannot be corrected. To park in the inbox, in
  this order after that call:
  1. `post` a `question` entry whose `item` is the queue item's id, with a one-line title, a body
     holding the question in full and everything the user needs to answer it without visiting a
     session, and a `ref` to the pull request or the queue. An earlier question about this
     item that no queue entry names (a session that stopped between posting and marking leaves
     one) is not reused: post a new entry.
  2. Write the `inbox:` mark.
  3. Notify the user once.
- **No session decides a question whose copy is in the inbox.** A session cannot close an open
  entry, so the user could still answer it against the decision. An `inbox:` mark that lacks a
  field is read like any other `inbox:` mark (§2, *Answers from the inbox*): it waits for the
  user, and the final report names it as a park without its justification (§5).

Confirm the resolved parameters back to the user in one or two lines, windows included, then run
`${CLAUDE_SKILL_DIR}/../powerup/powerup-mark resolved` and start. Until that line is recorded the
setup questions above are asked freely; from then on the windows gate every question (a fleet's
`run.json` counts as resolved).

## 2. Each session: one item

1. **Check usage first** (§3). If it is at or over the threshold, stop (§5). Then, if the time is
   inside an availability window (§1d) and the queue holds entries marked `blocked on user — Q:`,
   first re-test each against both lists of *Decision authority*: decide and record any that do
   not meet an ask-list bullet's stated conditions. Ask the rest in one AskUserQuestion round and
   write the answers back before taking an item. And at any time of day, when the inbox tools
   (`post`, `answer`, `mine`, `wait`) are listed, loading them if they are deferred, call `mine`
   with your directory and take up the answers to this run's parked questions (*Answers from the
   inbox*, below).
2. **Read the queue** freshly. The user may have reordered it since the last session, and their order
   wins. Take the **first unfinished item not blocked on the user**. Items the queue or memory marks
   as parked or "ask first" are asked about inside an availability window (§1d) and skipped outside
   one; note skipped ones for the final report. An item parked in the inbox (an `inbox:` mark) is
   the exception: it is never asked about in a session, and is skipped until its answer has been
   written back (step 1).
3. **Check the item's size at intake** (design-doc's *Slice size*), before any design opens, and
   record the result as the item's intake line: `design-ledger open` where a design opens
   (design-doc's *Slice size*), else one line in the item's queue entry. An item over it is split first; the split
   is yours to make (*Decision authority*), and the parts enter the queue at the item's rank.
4. **Do the item** under the project's own workflow, to its natural end: merged (if authorized), or a
   PR left open with review done (if not).
5. **Update the queue**: tick the item, or mark it in progress or blocked with a one-line reason. File
   any follow-up work you discovered into the queue, so it isn't lost in a handoff. Move the
   project's issue tracker with it where the user's tracker preference says to (delivery §C).
6. **Check usage again** (§3). Under the threshold: hand off (§4). At or over: stop (§5).

**Answers from the inbox** (step 1). Handle each inbox entry id that a queue entry names, and no
other. The queue names an id on one of two lines: the park mark `blocked on user — inbox: <id> — …`
(§1d), with or without its authority fields, and `answered — inbox: <id> — <the answer>`, written
over the mark when an answer comes back. What to do follows from the line and from how `mine`
lists the entry, in its own lists or under `elsewhere`:

| | The line naming the id | `mine` lists the entry | Do |
|---|---|---|---|
| a | the park mark | answered | Write the `answered` line over the mark, only if the mark is still there. Treat the answer as §1d treats one given in a window, then acknowledge. |
| b | an `answered` line | answered | Treat the answer on the line as §1d treats one given in a window, again, then acknowledge. Nothing else: an earlier session stopped before it could, or another slot's write won. |
| c | the park mark | open | Nothing. The item stays blocked. The question is not asked in a session and not re-tested against *Decision authority*, inside a window or outside one: the inbox is where it is answered. The final report names a mark that lacks an authority field (§5). |
| d | the park mark | not listed, or the inbox off or failing | Nothing. The item stays blocked, and the final report names it with the id (§5). |

- **Acknowledge only when the queue carries the answer.** Read the queue entry back after your
  own write attempt, and acknowledge only if it carries the `answered` line for that id, yours or
  another session's. Use `mine`'s `ack`, passing the entry's `item`, and `take: true` when the
  entry is listed under `elsewhere`. An acknowledgement refused because the entry is done means
  another session took it; that is not an error.
- **The answer is handled as §1d handles one given in a window.** The `answered` line is §1d's
  write of the answer into the queue entry. Rows a and b are all step 1 does with it; the item no
  longer waits on the inbox, and the session that next reaches it reads the answer on the line.
- **A line that names an id stays on its queue entry**, through a tick, a status or a split, until
  that inbox entry has been acknowledged. An `answered` line whose entry is still listed answered
  means the acknowledgement, and perhaps the exclusion, are missing, which is what row b relies on.
- **An entry whose id the queue names nowhere is not taken up**, whatever its item. An `answered`
  line whose entry is no longer listed needs nothing done.

**Items too large for a session.** If an item clearly spans several phases (design, then slices), a
*phase boundary* counts as an item boundary. Finish the phase, leave everything durable (committed,
pushed, written down), and hand off "continue item X at phase Y".

**Resumable state** means: committed, pushed (as a draft PR if needed), nothing uncommitted left
behind, and the queue entry saying exactly where the item stands.

**Crossing the threshold mid-item.** Do not start new expensive steps such as another review round,
an agent fan-out, or a new slice. Bring the work to resumable state, then stop (§5).

**Before any fan-out** (multi-agent review, workflows), estimate its cost as a percentage of weekly
usage. If that estimate would cross the threshold, use the cheaper form or defer the step.

## 3. Reading usage

Call `mcp__phase-handoff__context`. It reports rate limits, including the weekly one, with current
usage and pace. Compare the **weekly** figure against the threshold. Ignore the 5-hour window for the
stop rule, but if it is exhausted, say so and stop rather than stalling.

If the tool is unavailable or reports no weekly figure, you cannot enforce the threshold. Say so, and
stop after the current item instead of chaining blind.

## 4. Handoff

Call `mcp__phase-handoff__handoff` as the **last action** of the session, then end the turn. A
call made soon after something the user typed may be held by the phase-handoff mod: its denial says
what to do, and powerup's phase-boundary rule has the rule in full. The
prompt must stand alone, because it is all the next session knows. Start it with the same command that
started this run (`/queue-run`, or a wrapper such as `/powerup-auto`; `/powerup:queue-run` and
`/powerup:powerup-auto` when installed as the `powerup` plugin) so the same skills load again,
and include:

- **Stop threshold:** the absolute weekly percentage, e.g. `stop at 62% weekly`.
- **Queue:** the exact locator from §1b.
- **Merge authority:** the exact rule from §1c.
- **Availability windows:** the rules and time zone from §1d, or `none`.
- **Standing exclusions:** anything the user said to always ask about, or to never touch, in this run,
  including questions they declined inside a window (§1d).
- **Where things stand:** what just finished (PR numbers, merge commits), anything in flight, and
  any tracker write still owed (delivery §C). If
  the next item is a continuation, include its phase and any hard-won context it needs. Otherwise, let
  the next session read the queue itself; don't pre-pick an item the user might reorder.

Before calling it, make sure everything the next session needs is on disk or in the queue: commits
pushed, the queue updated, notes written. A handoff prompt is not a substitute for durable state.
So the prompt never restates a parked question or its status, since the queue entry, or the inbox
entry its mark names, is its only copy. It also never carries forward a list of what the final report owes. Anything owed is appended
once to a notes file on disk, and the prompt names that file by path. Intent: a prompt that carries
the previous prompt's lists grows every session, and a question copied as a conclusion travels
without the reason that would let a later session re-test it.

If the handoff tool is unavailable, stop (§5) and print the ready-to-paste prompt instead.

## 5. Stopping

Stop when any of these holds: the threshold is reached, the queue has no unblocked items left (an
item parked as blocked on the user counts as blocked, §1d), or something is broken in a way the chain shouldn't guess
past (CI infrastructure down, auth expired). Review non-convergence is not a stop: the owed direction verdict (delivery §C) is the
agent's and a fresh advisor's, and only a cut that drops or demand-defers work goes to the user,
inside a window asked, outside one parked (§1d) like any other question.

Run `${CLAUDE_SKILL_DIR}/../powerup/powerup-mark clear` at the stop, whichever command started the
chain, so a later unrelated compaction in this tree injects nothing.

The final report covers:
- **Done this run:** items with PR or merge links.
- **Left in flight:** state and exact resume point.
- **Skipped or needs you:** parked or "ask first" items, blocked items with reasons, and any open PRs
  awaiting merge. Name each item parked in the inbox with its entry id, and say which marks lack
  an authority field and which name an entry the inbox does not list.
- **Usage:** weekly usage at start and at stop.
- **Resume line:** a ready-to-paste `/queue-run …` prompt, with the threshold left as a blank for the
  user to fill in, since it will differ next time.

**The report goes to the inbox too.** When the inbox tools are listed (load them if they are
deferred), `post` the report as one `report` entry before the stop's notification. The title is the
stop's one line, the line the notification leads with; `ref` is the queue's locator; pass no
`item`. The body is the report under an opening note that says three things:
- This entry only informs. The front desk finishes it with `answer` and no `text` once the user has
  seen it; a decision passed as `text` on it is filed and read by no session.
- An item named here with an inbox entry id is answered on that entry, at the front desk, unless
  the report says the inbox does not list that entry.
- Anything else here that needs the user's decision, such an unlisted item included, is told to a
  session, for instance in the prompt that starts the run again.

The reply decides, with no `mine` call first. With no inbox tool, a reply of `inbox: 'off'`, or a
refusal that cannot be corrected, the report is printed only. A refusal that can be corrected (for
example a body line that reads as an Answer heading, or a title or `ref` of more than one line) is
corrected and the post made again. The notification is then the stop's line with a short tail saying the report is at the
front desk, or that the post was refused, still under 200 characters. The printed report stays the
turn's final message and comes last; when it was posted, it names the entry's id. Whether the
notification was sent is known only after the post, so the printed report alone says so, and the
posted copy leaves it out. A stop carried out twice posts twice.

## Decision authority

Intent: a run goes unattended, and the user is in the loop only for what matters. This section is
the single owner of who decides what. Other skills cite it rather than restate it.

**Always ask, even mid-chain.** Merging is the only outward action this skill authorizes on its own,
and only per §1c; tracker writes are authorized by the user's tracker preference alone (delivery
§C). Merging covers only **the change for the item you are working**. Any other change, such as a PR
someone else opened, a fix you noticed on the way or a change you were asked to look at, is filed or
left for the user, never merged by you, even when it is small and green. Still stop and ask before:
releases or publishing, deploys, anything touching live infrastructure, destructive git (force-push,
history rewrites, deleting branches you didn't create), and anything the project's instructions mark
as needing the user.

**Ask the user** about a decision in the work itself when it:
- removes or changes something that works today and is relied on. "Relied on" means a part of the
  project's public surface: whatever a user or a program outside the code base invokes, sets,
  sees or reads. Examples are a command and its options, an API endpoint or exported signature, a
  configuration key, a screen or flow, a default, a status or exit code, and an output, wire or
  storage format. Internals are not it: a private function, a layout nothing outside reads, a
  test helper;
- adds public surface in that sense, or decides whether a feature is built at all;
- widens what is accepted silently, deleted or trusted (trust, security, data loss);
- makes any other practical trade-off, such as a default that is slower but safer;
- drops work: a cut that removes it, or a deferral to a ticket that waits for demand;
- is one the agent and the advisor disagree on, after one consultation at the next tier up.

**The agent and the advisor decide alone** everything else, record it (`design-ledger decide` in a
design, else the item's queue entry or the review ledger's verdict note), and
list it in the final report:
- splits (design-doc's slice size), order, and the internal mechanism;
- deferrals to a ticket that is queued without a demand gate, and cuts whose moved work is queued
  that way, so that the end result is unchanged once every slice ships;
- strict improvements within the ticket's intent: a crash becomes a coded error, a dead end gets a
  way out, a wrong message is fixed, a fail-open is closed. Tightening what is accepted, deleted or
  trusted is one of these.

A decision is on the ask list only when it meets a bullet's stated conditions; a category's name
("drops work", "trust") standing in for those conditions is not a fit. One that meets the stated
conditions of bullets on both lists is asked. An advisor's ruling on authority quotes the bullet it
rests on, or it is not a ruling. A user rule about a procedural action, such as "do not move the
ticket to Done", withholds that action only; the decision beneath it stays where these lists put it. Inside an availability window, ask and
continue (§1d). Outside one, do not ask: park the item (§1d) and work on another.

## Getting the user's attention

The user does not watch the chain. Whenever the run needs them, send a `PushNotification` (load it
with ToolSearch `select:PushNotification` if it is deferred) **before** ending the turn or calling
AskUserQuestion, with `status: "proactive"`. That covers every stop in §5, every ask above, a
question asked mid-item, and an action the permission system denied that the run needed. **Send it
even when the user seems to be at the terminal:** an open terminal, or a recent message from them,
does not mean they are watching the session, so never skip the notification on that judgement. One
line, under 200 characters, leading with what they must act on, e.g. "ISSUE-63: decision needed —
index rebuild cost on large repos" or "queue-run stopped at 80% weekly: 3 merged, 1 PR open".

A parked item (§1d) is notified once, when it is parked, so the question is waiting when the user
looks. When the question is in the inbox, the notification says so: the user answers it at the
front desk, not in a session. Do not notify at handoffs, item merges or routine progress; the chain continuing needs nothing from
them. If the tool answers "not sent", carry on, and say in the turn's final message that it was not
sent, so a skipped notification is visible rather than assumed delivered.
