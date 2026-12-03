# Queue

What is planned for this repository and not built yet, in the order it is meant to be taken up. An
item is ticked when its pull request merges. A deferral made during a design or a review is added
here in the same change, so that "queued" always means a line in this file.

This file is the queue until the inbox store can hold one (item 2). After that, where a project's
queue lives is a preference of that project.

The order was proposed by the agent on 2026-12-02. The user confirmed that the front desk comes
first in importance and that the panel comes last; the rest of the order is not confirmed.

## Inbox

- [ ] **1. The front desk as mediator.** The front desk is the one place the user talks to every
  other session through. It was split into parts on 2026-12-02, each with its own design and pull
  request. A part is ticked when its pull request merges, and item 1 is ticked when its last
  part is.
  - [x] **1a. Asking for status.** "How is project X doing" makes the front desk ask that project's
    session for a status report and relay the reply, instead of reading the repository itself.
    Designed and implemented in pull request #32, which also adds the design memo
    `docs/design/2026-12-02-desk-ask.md`.
  - [x] **1b. Relaying the user's words.** The front desk passes on what the user says to a
    session as a `message`, a second kind of its own, whose body must be one whole prompt the user
    sent at the front desk. Designed in `docs/design/2026-12-02-desk-relay.md` and implemented in
    the same pull request.
  - [x] **1c. Speaking up.** When a session posts a question or an owed action while a front desk
    is running, the front desk tells the user without being asked to watch (narrowed on 2026-12-02
    to entries that need the user, see below). The front desk's mod keeps no record of what it
    told: it asks the store each time. Designed in `docs/design/2026-12-02-speak-up.md` and
    implemented in the same pull request.
  - [x] **1d. Starting a session.** At a front desk the mod declares a tool, `start`, that runs
    `claude --bg` in a checkout the store lists for a project, after the user confirmed that call
    in Claude Code's permission dialog. The session starts with no instruction; what the user
    wants said to it goes as a `message`. Designed in `docs/design/2026-12-02-desk-start.md` and
    implemented in the same pull request. Resuming was split off, see below.

  Part 1l is taken up first of all open parts and items (the user, 2026-12-03: put it at the top
  of the queue):
  - [ ] **1l. An answer wakes the session that asked.** The inbox gives a work session a turn for a
    request or a message, and never for the answer to its own question or owed action. A session
    that posted and then went idle hears the answer only if it happens to call `mine` or `wait`
    again; on 2026-12-03 the gt-app restyle session sat idle on an answered "merge it?" until it
    checked by itself. When the front desk answers a question or an owed action, the posting
    session gets a nudge like the one a message gives, idle or mid-turn: it carries no text, only
    that entry X has an answer, call `mine` and decide what to do with it. The agent decides,
    including doing nothing more than noting it (for example when the user told it to stop).
    Not designed. Settled with the user on 2026-12-03:
    - Only an answer to a question or an owed action wakes a session; marking a report seen does
      not.
    - A nudge reaches only a running session, and an answer never starts or resumes one. An answer
      to a stopped or ended session waits for 1f or item 9.
    - A session mid-turn gets it inside that turn, as the front desk does in 1c.
    - Since an answer now leads to action unasked, item 7 (an answer is checked against what the
      user sent) should land with this or soon after.

  Parts 1g–1i make `start` usable, and are taken up before every other open part and item (the
  user, 2026-12-03: these are what is needed to start using the front desk). Part 1e, whose
  implementation had already begun, finishes first. As built, `start` is practically unusable:
  - [x] **1g. `start` is offered to a front desk that becomes one after it starts.** The mod
    declared `start` only in `session.start`, and only when the session's directory was the store
    then. The desktop app starts a session as a pre-warmed spare in `<config>/spares/…` and moves
    it into the store's folder when the user opens it, so a front desk opened from the app never
    got the tool. Reproduced on 2026-12-03, with a driver standing in for the app; the mod now
    also offers it at `classic.SessionStart`, which the move raises in the new folder. The app
    answers its sessions' permission requests itself, so a start there is refused with its own
    reason (question 2026-12-03-bfa8 asks whether the app's dialog may confirm one). Designed in
    `docs/design/2026-12-03-desk-claim.md` and implemented in the same pull request.
  - [ ] **1h. A start says how the session runs.** `start` runs bare `claude --bg` in the
    checkout. It should take, within what the user asked for: the model and effort, and whether to
    run in the checkout or in a new worktree cut from a named branch (for example to continue work
    on an unmerged branch). Whether a permission mode may be named stays as decided on 2026-12-02
    (no).
  - [ ] **1i. The front desk may write the prompt, within the user's intent.** Today a started
    session gets no instruction, and a `message` must be one whole prompt of the user's, verbatim,
    so the front desk cannot hand over what it found (a branch, a locked worktree, a blocked older
    session). The front desk may write a prompt bounded by what the user asked: for "continue the
    gt-app restyle", a brief that names the branch and what not to touch. The session receives two
    marked parts: the user's own words, verbatim, which carry the user's authority and set the
    scope; and the front desk's brief, marked as the front desk's, followed only within that scope.
    Where the brief reaches beyond the user's words, the user's words win and the session asks the
    user. Applies to `start` and to `message`. Changes the 2026-12-02 rule below.

  The parts below do not share that priority.
  - [x] **1e. A session says where it stopped.** Narrowed in its design to the state Claude Code
    reports: a work session's mod keeps, beside its registry file, whether the session is busy,
    waiting for the user (and on what) or idle, and since when, and the front desk's `mine` shows
    it. The session's agent does nothing. Designed in `docs/design/2026-12-02-session-state.md` and
    implemented in the same pull request. The end of the last turn was split off, see 1j.
  - [ ] **1f. Resuming a session that stopped.** Split from 1d on 2026-12-02. Stopping a session
    belongs here too. Not designed. What the spikes for 1d showed, in Claude Code 2.1.334: a
    stopped background session stays listed by `claude agents --json --all`; `claude --bg --resume
    <id>` wakes it under its id; resuming one that still runs starts a copy; an interactive
    session that ended is in neither list. What an ended session leaves in the store (today
    nothing: its registry file and its state file go) is decided here, by what a resume needs.
    Stopping a session ends its turn with an empty text (seen in the 1e spike).
  - [ ] **1j. The end of a session's last turn.** Split from 1e on 2026-12-02: the store would keep
    why a session's last turn ended and a bounded part of its final text, so the front desk can
    say where a session stopped without asking it. Not designed. The user decided on 2026-12-03:
    not now, but keep the part. Four questions go with it: the turn that
    answers a front desk's request is the session's own, so the kept text would often be that
    reply; a turn ended by a declined dialog or by stopping the session has an empty text; the kept
    text would put every project's session words in one folder and in the front desk's context,
    while `answer` compares nothing with what the user sent (item 7); and how much of that text
    the store may hold (design memo `docs/design/2026-12-02-session-state.md`, C12(1)).
  - [ ] **1k. Speaking up when a session starts to wait.** Since 1e the front desk can see that a
    session waits at a permission dialog or a question, but only when it calls `mine`. The user
    decided on 2026-12-03 that a session hanging on something that cannot be resolved without them
    should be told to them, which widens the decision below beyond entries. Not designed; which
    kinds of waiting count, and when the front desk speaks, are for its design (design memo
    `docs/design/2026-12-02-session-state.md`, C9).

  Decided by the user on 2026-12-02, and binding on every part:
  - The front desk may ask a session for status without confirming with the user first, and
    relays the user's words quoted as theirs. It never instructs a session on its own initiative.
    (Loosened by the user on 2026-12-03, part 1i: the front desk may add a brief of its own, marked
    as its own and within the intent of the user's words, which are still passed verbatim.)
  - Starting or resuming a session is confirmed with the user each time.
  - The front desk speaks up by itself only for entries that need the user (a question or an owed
    action).

  Decided by the user on 2026-12-03 (question 2026-12-02-7ee6):
  - The front desk also tells the user when a session hangs on something that cannot be resolved
    without them (part 1k, not built yet).
  - The end of a session's last turn is not kept now, and its part stays in the queue (1j).
- [ ] **2. The queue and ideas in the store.** A project's queue can live in the store, chosen per
  project. An idea is a queue item whose work is "explore this", so both are one thing. The front
  desk can file one for a project. Touches queue-run's queue lookup and queue-fleet's `fleet` tool,
  which claims queue rows. This file moves into the store when it ships.
- [ ] **3. The store can be browsed by project.** An entry's file name carries only a date and four
  hex characters, and `projects/<slug>.md` lists checkouts but not entries. Also: nothing prunes
  `done/`. Best designed together with item 2, since both change the store's layout.
- [ ] **4. An orphaned question (part 3d).** A session that stops between `post` and marking its
  queue entry leaves a question nothing is tied to. A second park then posts a duplicate, and an
  answer to the first is never taken up. Fix it in the store, with a test.
- [ ] **5. Withdrawing a question.** A session can withdraw a question it posted, for example when
  it later decides the matter itself. Every withdrawn question is named in that session's report.
- [ ] **6. Owed actions as their own entries (part 3f).** An action only the user can take (a grant
  for a refused tracker write, a merge or deploy left to them) is posted as an `owed` entry when it
  arises. Today it appears only inside the final report. Needs item 4's no-duplicates rule. Also
  here: `answer` should refuse text on a `report`.
- [ ] **7. An answer is checked against what the user sent.** `answer` commits whatever text a
  front desk passes as the user's answer and compares it with nothing. Since part 1c a front desk
  takes turns nobody at the terminal started, each beginning with entries that sessions wrote, so
  the check is placed here and not at the end (deferred from part 1c, design memo
  `docs/design/2026-12-02-speak-up.md`, C7). The front desk already records the prompts the user
  sent, for messages.
- [ ] **8. What an answer means (part 3e).** Whether a "no" that decides differs from "not now"; a
  lasting line in the queue for "the user put this off", so a restarted run does not ask again; how
  an unclear or partial answer is followed up.
- [ ] **9. Answers nobody collects.** A session checks the inbox when it starts work on an item, so
  an answer to a session that has ended is acted on. The front desk can retire an answered entry
  that no session will ever collect.
- [ ] **10. Reaching the user on their phone.** A new entry that needs the user sends a notification
  the way queue-run does (`PushNotification`, queue-run "Getting the user's attention").
- [ ] **11. The default store is outside the configuration directory.** A front desk opened in
  `<config>/lonic/inbox` gets Claude Code's warning that edits inside the configuration directory
  always ask. Harmless, since the front desk edits no files, but every user sees it.
- [ ] **12. Reports posted more than once.** A repeated stop can post a duplicate report, and a
  fleet posts one report per worker.
- [ ] **13. A message has an age limit.** A reply to a message older than a bound is refused, so
  that a message whose front desk went away is not taken by a session that looks much later
  (deferred from part 1b, design memo `docs/design/2026-12-02-desk-relay.md`, limits).
- [ ] **14. A store's front desk notes follow the version.** `CLAUDE.md` and `AGENTS.md` in the
  store are written once, where missing, so a store made by an older version never tells its front
  desk about requests or messages. Found in the live run of part 1b. Deleting them does not settle
  it either: the next tool call from any session, an older one included, writes them back in that
  session's version. The newest version that wrote to a store should win, and an older session
  should never write its notes over a newer store's (added 2026-12-02, see items 18–21).
- [ ] **15. Left-over prompts and state files are swept away.** A front desk's `.typed` file, and
  since part 1e a work session's `.state` file, can outlive its registry file (a session that died
  without an end, an end while the inbox was off). The server does not read it unless that session
  is resumed and registers again, and nothing removes it. A prompt's record could also take its
  session id when the prompt is sent, not when it is written, so that none lands under the session
  that follows.
- [ ] **16. Speaking up without a nudge.** The front desk speaks only when the posting session's
  line reaches it while it runs. An entry posted by a session without the mod, or while no front
  desk was running, is found only by the count and `mine`, and by a `wait` loop when one is running
  as it is posted. Speaking from the scan closes that, and needs a record of what was told that has
  an owner across a session's end, clear, resume and reload (deferred from part 1c, design memo
  `docs/design/2026-12-02-speak-up.md`, C5).
- [ ] **17. A request or a message that reaches an agent.** When the store holds a request or a
  message, open, for a session, the sentence for it is passed on to whichever loop of that session
  it was delivered to, a subagent or a teammate included, which can then reply in the session's
  place. The mod itself sends the sentence to the session and not to an agent, so this arises only
  when something else delivers it to one. The line for a question or an owed action is taken when it
  reaches an agent (part 1c); decide whether the two sentences should be too. Found in the review of
  part 1c; the code is from parts 1a and 1b.
  Items 18–21 are about moving to a new version of the inbox and the skillset. Today every release
  ends the same way: running sessions keep the old version until they restart, a busy interactive
  session can only be stopped by killing it, and the store's notes cannot be cleaned up while an
  older session runs. Proposed at the front desk on 2026-12-02, to be looked at on 2026-12-03; not
  designed, and the order among them is not confirmed.
- [ ] **18. Version skew is harmless.** The store records the newest protocol version that wrote
  to it. Sessions on an older version keep working against it, but never write over what a newer
  one wrote (item 14 is one case). The store's format stays backward-compatible by policy, so that
  only a change to the format itself needs every session restarted.
- [ ] **19. Tools reload without a restart.** The inbox server notices that a newer version is
  installed, restarts itself and tells Claude Code its tool list changed, so a running session gets
  new tools (such as `start`) without a restart. Instruction text already in a session's context
  stays old. Starts with a spike: does Claude Code pick up a changed tool list mid-session?
- [ ] **20. Upgrading by drain and restart.** On an upgrade the front desk asks every registered
  session to stop at the end of its turn and say where it stopped (part 1j; part 1e gives only
  whether a session is busy, waiting or idle), then starts or resumes each on the new version
  (parts 1d and 1f), with the user confirming as those parts require. The front desk itself holds
  no work state and simply restarts. Needs parts 1e, 1f and 1j.
- [ ] **21. Work sessions run in the background by default.** A `claude --bg` session can be
  stopped and respawned cleanly; an interactive one in a terminal can only be killed. Decide whether
  work sessions are started in the background by default, with `claude attach` for watching one.
- [ ] **22. An inbox panel in Claude Code.** Read and answer entries in a panel, without a front
  desk conversation. Last, after everything above.

## Decided against

- **File-system events for `wait`.** It scans the store on a timer instead (every ten seconds). A
  watcher is unreliable on a synced folder and would need the scan under it anyway.
- **Noticing an answer typed by hand.** An answer typed under `## Answer` is committed when the
  user tells the front desk. Nothing watches the file.

## Not looked at

- Only the inbox work was searched for deferrals. The fleet, the phase-handoff mod and the delivery
  tools may have their own, recorded nowhere but in session notes.
- Pull request #16 (the Codex port) is open and has been left alone.
