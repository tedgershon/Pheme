"""Model-check binary settlement and replay-trace generation. Standard library only.

    python scripts/formal/check_settlement.py                # model, broken variants, trace
    python scripts/formal/check_settlement.py --variant NAME # one broken variant's counterexample
    python scripts/formal/check_settlement.py --property NAME # one property of the real model
    python scripts/formal/check_settlement.py --write-trace  # regenerate the replay trace

Explores every reachable state of settlement_model.py breadth first, so each
counterexample is a shortest one. Exits non-zero when a property fails on the
real model, when a broken variant fails to break its property, or when the
committed replay trace is no longer the model's witness.
"""

from __future__ import annotations

import argparse
import json
import platform
import re
import sys
import time
from pathlib import Path
from typing import NamedTuple

import settlement_model as model

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TRACE = HERE / "settlement_trace.json"


def explore(initial, successors, properties, *, goal=None, prune=None):
    """Breadth-first search of every reachable state.

    Checks each property when a state is first reached and stops at the first
    violation, or at the first state satisfying ``goal`` when one is given.
    ``prune(state, step, next_state)`` may refuse a transition.
    Returns (stats, finding) where finding is None or (name, trace).
    """
    started = time.perf_counter()
    parents = {}
    level = []
    for state in initial:
        if state not in parents:
            parents[state] = None
            level.append(state)
    transitions = depth = 0

    def trace_to(state):
        steps = []
        while parents[state] is not None:
            previous, step = parents[state]
            steps.append((step, state))
            state = previous
        return state, steps[::-1]

    def check(state):
        if goal is not None:
            return ("goal", trace_to(state)) if goal(state) else None
        for name, holds in properties.items():
            if not holds(state):
                return name, trace_to(state)
        return None

    def stats():
        return {"states": len(parents), "transitions": transitions, "depth": depth,
                "seconds": time.perf_counter() - started}

    for state in level:
        if (found := check(state)) is not None:
            return stats(), found
    while level:
        following = []
        for state in level:
            for step, nxt in successors(state):
                if prune is not None and prune(state, step, nxt):
                    continue
                transitions += 1
                if nxt in parents:
                    continue
                parents[nxt] = (state, step)
                following.append(nxt)
                if (found := check(nxt)) is not None:
                    depth += 1
                    return stats(), found
        if following:
            depth += 1
        level = following
    return stats(), None


def narrate(start, steps, *, indent="    "):
    lines = [f"{indent}Start: {model.describe_start(start)}"]
    for number, (step, after) in enumerate(steps, 1):
        lines.append(f"{indent}{number}. {model.describe_step(step, after)}")
    return "\n".join(lines)


def check_model(properties=None):
    """Explore the real model, checking every property or only those named."""
    chosen = model.PROPERTIES if properties is None else {name: model.PROPERTIES[name] for name in properties}
    return explore(model.initial_states(), model.successors, chosen)


def report_violation(finding, stats):
    name, (start, steps) = finding
    print(f"FAIL model: {name} is violated after {len(steps)} steps "
          f"({stats['states']:,} states explored).")
    print(f"  Property: {model.PROPERTIES[name].__doc__}")
    print(f"  Harm: {model.HARM[name]}.")
    print(narrate(start, steps))
    print(f"    Violation: {model.describe_violation(name, steps[-1][1] if steps else start)}")


def check_variant(name):
    target = model.VARIANTS[name]
    return explore(model.initial_states(), lambda s: model.successors(s, name),
                   {target: model.PROPERTIES[target]})


# ── Replay witness ────────────────────────────────────────────────────────────
#
# The replayed settlement: an admin backroll refunds a late bet and leaves the
# market open; two dispatcher requests read the same expired proposal; one
# settles it while the other waits for the market lock and then succeeds, as a
# retry does, without a second ledger entry. The search tracks which of these
# happened along each path, so it runs on (state, events) pairs.

GOAL = frozenset({"backroll_refunded", "settled", "retry_succeeded_without_writes"})


class Tracked(NamedTuple):
    state: model.State
    events: frozenset  # witness events seen on the path


def witness_events(events, step, after):
    events = set(events)
    if step.actor in model.DISPATCHERS:
        finalize = step.call[:1] == ("finalize_resolution",)
        if step.action == "call" and step.result is None and finalize:
            events.add(f"waited:{step.actor}")
        if step.action == "commit" and finalize and step.result.error is None:
            if step.result.effects:
                events.add("settled")
            elif f"waited:{step.actor}" in events:
                events.add("retry_succeeded_without_writes")
    if (step.actor == model.BACKROLL and step.action == "commit" and step.result.error is None
            and step.result.effects.cancelled and after.status != model.CLOSED):
        events.add("backroll_refunded")
    return frozenset(events)


def tracked_successors(tracked):
    for step, after in model.successors(tracked.state):
        yield step, Tracked(after, witness_events(tracked.events, step, after))


def realizable(before, step, _after):
    """Refuse orders PostgreSQL would not produce, so the replay can force each step.

    A released row lock goes to the waiting transaction before any newcomer,
    and the replay drives one waiter at a time.
    """
    state = before.state
    waiting = [n for n in model.CALLERS if model.caller(state, n).pc == "waiting"]
    if not waiting:
        return False
    if step.action == "call" and step.result is None:
        return True  # a second waiter
    if state.lock is None:
        return not (step.action == "acquire" and step.actor in waiting)
    return False


def find_witness():
    initial = [Tracked(state, frozenset()) for state in model.initial_states()]
    stats, finding = explore(
        initial, tracked_successors, {},
        goal=lambda t: GOAL <= t.events and t.state.settled_track == "proposal",
        prune=realizable,
    )
    if finding is None:
        raise SystemExit("The model has no behavior matching the replay witness.")
    _, (start, steps) = finding
    return stats, start.state, [(step, tracked.state) for step, tracked in steps]


def market_json(state):
    return {
        "status": state.status,
        "proposed_outcome": state.proposal,
        "deadline_passed": state.window_over,
        "resolved_outcome": state.resolved_outcome,
        "resolved_automatically": state.resolved_auto,
        "bets": sorted(state.live),
        "credits": [{"kind": c.kind, "user": c.user, "covers": sorted(c.covers)} for c in state.ledger],
    }


def call_json(call):
    return [list(arg) if isinstance(arg, tuple) else arg for arg in call]


def dump_trace(trace):
    """JSON with each list of plain values on one line, so the steps stay short."""
    text = json.dumps(trace, indent=2)
    return re.sub(r"\[\s+((?:\"[^\"]*\"|true|false|null|-?\d+)(?:,\s+(?:\"[^\"]*\"|true|false|null|-?\d+))*)\s+\]",
                  lambda m: json.dumps(json.loads(m[0])), text) + "\n"


def trace_json(start, steps):
    out = {
        "about": ("Representative settlement replayed in PostgreSQL by scripts/db/settlement_replay.py. "
                  "Generated by `python scripts/formal/check_settlement.py --write-trace`; do not edit."),
        "bets": {s: {"user": model.OWNER[s], "side": model.side(start, s)} for s in model.STAKES},
        "start": market_json(start),
        "steps": [],
    }
    for number, (step, after) in enumerate(steps, 1):
        result = None
        if step.result is not None:
            result = {"error": step.result.error, "outcome": step.result.outcome,
                      "writes": bool(step.result.effects)}
        out["steps"].append({
            "number": number,
            "actor": step.actor,
            "action": step.action,
            "call": call_json(step.call),
            "result": result,
            "detail": step.detail,
            "text": model.describe_step(step, after),
            "lock": after.lock,
            "sessions": {n: model.caller(after, n).pc for n in model.CALLERS
                         if model.caller(after, n).pc != "idle"},
            "market": market_json(after),
        })
    return out


# ── Report ────────────────────────────────────────────────────────────────────


def bounds():
    layouts = "; ".join(
        f"{name}: " + ", ".join(f"{s} {model.OWNER[s]} {sides[s]}" for s in model.STAKES)
        for name, sides in model.STAKE_SIDES.items())
    return "\n".join([
        "Bounds: one binary market, closed with its bets placed.",
        f"  Bets ({len(model.STAKE_SIDES)} layouts): {layouts}.",
        (f"  Dispatcher requests: {', '.join(f'{d} x{model.REQUESTS[d]}' for d in model.DISPATCHERS)}"
         " (normalize_market_state); admin resolutions: "
         f"{', '.join(f'{a} x{model.REQUESTS[a]}' for a in model.ADMINS)} (YES, NO or AMBIGUOUS);"
         f" backroll: 1 request ({len(model.BACKROLL_LATE)} cutoffs, closing or not)."),
        ("  The creator proposes YES/NO or starts community resolution whenever the market is closed;"
         " one user may file the first concern; each deadline passes once per window, ending its vote"
         " YES, NO or INCONCLUSIVE, with at most one tally-changing vote still in flight."),
    ])


def run_all(write_trace: bool) -> int:
    failed = False
    print(f"Settlement model check (Python {platform.python_version()})")
    print(bounds())
    print()

    stats, finding = check_model()
    if finding is None:
        print(f"PASS model: {len(model.PROPERTIES)} properties hold in all {stats['states']:,} reachable "
              f"states ({stats['transitions']:,} transitions, {stats['depth']} steps deep) "
              f"in {stats['seconds']:.1f} s.")
        for name, holds in model.PROPERTIES.items():
            print(f"  {name}: {holds.__doc__}")
    else:
        failed = True
        report_violation(finding, stats)
    print()

    print("Broken variants (each must break its property):")
    for variant, target in model.VARIANTS.items():
        stats, finding = check_variant(variant)
        if finding is None:
            failed = True
            print(f"FAIL {variant}: {target} still holds in all {stats['states']:,} states; "
                  "the property cannot detect this break.")
            continue
        _, (start, steps) = finding
        print(f"PASS {variant} breaks {target} in {len(steps)} steps "
              f"({stats['states']:,} states, {stats['seconds']:.1f} s).")
        print(f"  Change: {model.VARIANT_CHANGES[variant]}.")
        print(f"  Harm: {model.HARM[target]}.")
        print(narrate(start, steps))
        print(f"    Violation: {model.describe_violation(target, steps[-1][1])}")
    print()

    stats, start, steps = find_witness()
    generated = trace_json(start, steps)
    if write_trace:
        TRACE.write_text(dump_trace(generated), encoding="utf-8", newline="\n")
        print(f"WROTE {TRACE.relative_to(ROOT).as_posix()} ({len(steps)} steps).")
    elif not TRACE.exists() or json.loads(TRACE.read_text(encoding="utf-8")) != generated:
        failed = True
        print(f"FAIL {TRACE.relative_to(ROOT).as_posix()} is not the model's current witness. "
              "Rerun with --write-trace, then rerun the replay (scripts/db/test_migrations.py).")
    else:
        print(f"PASS {TRACE.relative_to(ROOT).as_posix()} is the model's witness "
              f"({len(steps)} steps, found among {stats['states']:,} states).")
    print(narrate(start, steps))
    return 1 if failed else 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--variant", choices=sorted(model.VARIANTS))
    parser.add_argument("--property", choices=sorted(model.PROPERTIES),
                        help="check only this property of the real model, so each gets its own verdict")
    parser.add_argument("--write-trace", action="store_true")
    args = parser.parse_args(argv)
    if args.property:
        stats, finding = check_model([args.property])
        if finding is not None:
            report_violation(finding, stats)
            return 1
        print(f"PASS model: {args.property} holds in all {stats['states']:,} reachable states "
              f"({stats['transitions']:,} transitions, {stats['depth']} steps deep) in {stats['seconds']:.1f} s.")
        return 0
    if args.variant:
        stats, finding = check_variant(args.variant)
        target = model.VARIANTS[args.variant]
        if finding is None:
            print(f"{args.variant}: {target} holds in all {stats['states']:,} states.")
            return 1
        _, (start, steps) = finding
        print(f"{args.variant} breaks {target} in {len(steps)} steps:")
        print(narrate(start, steps))
        print(f"    Violation: {model.describe_violation(target, steps[-1][1])}")
        return 0
    return run_all(args.write_trace)


if __name__ == "__main__":
    sys.exit(main())
