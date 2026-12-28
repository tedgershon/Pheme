---
name: verify-settlement
description: Model-check that a Pheme binary market settles exactly once (one terminal outcome, no duplicate or mixed payouts, refunds or voter rewards) across every order of concurrent dispatcher requests, retries, admin decisions and backrolls, then replay a representative settlement in real PostgreSQL. Use when a change touches finalize_resolution, private.settle_binary_market, admin_resolve_market, admin_backroll_market, escalate_to_admin_review, file_dispute, propose_resolution, private.distribute_voter_rewards, the community-resolution start route or backend/services/market_state_machine.py, when a new migration replaces any of them, or when asked whether settlement can double-pay. Its UPKEEP.md brings the model back in line with the code and records each property as in-sync, updated, bug or blocked; use it when scripts/skill_upkeep.py check fails on this skill, when its changes command lists settlement code, or for a catch-up pass.
---

Read `${CLAUDE_SKILL_DIR}/../../../.agents/skills/verify-settlement/SKILL.md` in full and
follow it. Resolve its relative links from that file's folder, not this one.
