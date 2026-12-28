---
name: verify-pheme
description: Verify a Pheme change by choosing the smallest convincing check and, when users would see the difference, driving the real app (Next.js, FastAPI, local Supabase) in Playwright with the fixture accounts. Covers setup, a read-only doctor, disposable stacks, live versus mocked results, production-only checks, evidence, busy or missing Docker, and teardown. Use before opening a PR, when asked to prove UI, API or SQL behavior, or when a browser run will not start. Its UPKEEP.md keeps the feature map current; use it when scripts/skill_upkeep.py check fails on this skill, when its changes command lists a feature, after source moves such as the feature-folder migration, or for a full pass over every feature.
---

Read `${CLAUDE_SKILL_DIR}/../../../.agents/skills/verify-pheme/SKILL.md` in full and
follow it. Resolve its relative links from that file's folder, not this one.
