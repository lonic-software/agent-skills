# Powerup: rationale

The evidence behind powerup's rules. `SKILL.md` holds the rules; this file is read only when
changing them (evolve).

## The author is not an orchestrator

Delegating mutation to executors was adopted to save cost and did the opposite. The first
diagnosis was cold starts. A later measurement (2026-09-18, three orchestrate-era sessions) found
that spawn-time cache writes were ≈0% of executor cost and re-reads were ≈86%. Executors lived ~177
turns each and reached a context of 206k at the median and 967k at the maximum, while the
orchestrator grew beside them (median 370k). Delegation moved the growing context; it did not bound
it.

## Cache lifetimes

- Subagent 5-minute cache, confirmed in two design sessions' transcripts: resumes ≤4.3 minutes
  after the agent's last request were warm, ≥6.4 minutes rebuilt, e.g. ~300k for the attacker,
  twice.
- A measured blanket 1-hour TTL for subagents was 8.6% *worse* (anthropics/claude-code#74318),
  because most subagent cache reuse happens within seconds.
- Reviewers around 100k: a cold-resumed round cost 160–260k and a fresh round 190–310k.
- Verified both ways: a completed `/code-review` agent resumes with its diff, mutation runs and
  findings intact, and a repeat `Skill` or `Agent` call starts a new agent.

## Bound every context

In one measured design session, re-reads were ~80% of the session, and all agent cache writes
together were roughly an eighth of the main thread's re-reads.

## Not while the user is talking

Twice a handoff cleared the session before the user could read the reply (user, 2026-11-20).

The rule then stopped too often: under bare `/powerup`, a closed design waited for a "go" because of
a message sent 30 minutes earlier, and again after an answer to an AskUserQuestion dialog
(2026-12-01). The prose was wider than the mod, which holds only within ten minutes of a typed
prompt. The user decided (2026-12-01) that whether a handoff waits must never depend on how recently
they typed, and (2026-12-02, asked once) that with the inbox on the hold goes entirely: the agent
posts its closing report, with the reply to their last message, and any open question to the inbox,
then hands off after the usual countdown, which they can still cancel. The options not chosen: keep
the hold for a session the user is typing in; remove it with a longer countdown. With the inbox
off the rule is unchanged on purpose: there is nowhere else to leave the reply, so the first
decision is met only with the inbox on. Design: `docs/design/2026-12-02-inbox-handoff.md`.
