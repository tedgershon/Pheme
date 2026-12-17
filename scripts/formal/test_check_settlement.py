"""Tests for the settlement checker's search and reporting. Standard library only, no model run."""

import json
import unittest

import check_settlement as checker
import settlement_model as model

# Two workers each add 1 to a counter by reading it and then writing read + 1.
# State: (counter, pc1, seen1, pc2, seen2, done, lock). Without the lock the
# second read can come before the first write and lose an update.


def counter_successors(locked):
    def successors(state):
        counter, *workers, done, lock = state
        for i in (0, 1):
            pc, seen = workers[2 * i], workers[2 * i + 1]
            if pc == "read" and (not locked or lock is None):
                nxt = list(workers)
                nxt[2 * i:2 * i + 2] = ["write", counter]
                yield f"w{i} reads {counter}", (counter, *nxt, done, i if locked else None)
            elif pc == "write":
                nxt = list(workers)
                nxt[2 * i:2 * i + 2] = ["done", None]
                yield f"w{i} writes {seen + 1}", (seen + 1, *nxt, done + 1, None)
    return successors


START = (0, "read", None, "read", None, 0, None)
NO_LOST_UPDATE = {"no_lost_update": lambda s: s[0] == s[5]}


class Explore(unittest.TestCase):
    def test_exhaustive_search_counts_every_reachable_state(self):
        stats, finding = checker.explore([START], counter_successors(locked=True), NO_LOST_UPDATE)
        self.assertIsNone(finding)
        # Either worker goes first: read, write, read, write. Both orders end in
        # the same state, so: start, 2 x 3 intermediate states, one final state.
        self.assertEqual((stats["states"], stats["transitions"], stats["depth"]), (8, 8, 4))

    def test_the_shortest_counterexample_is_reported(self):
        _, finding = checker.explore([START], counter_successors(locked=False), NO_LOST_UPDATE)
        name, (start, steps) = finding
        self.assertEqual(name, "no_lost_update")
        self.assertEqual(start, START)
        self.assertEqual([step for step, _ in steps], ["w0 reads 0", "w1 reads 0", "w0 writes 1", "w1 writes 1"])
        self.assertEqual(steps[-1][1][:1], (1,))

    def test_goal_and_prune(self):
        def goal(state):
            return state[5] == 2

        _, (name, (_, steps)) = checker.explore([START], counter_successors(locked=False), {}, goal=goal)
        self.assertEqual((name, len(steps)), ("goal", 4))
        # Refusing worker 1's first read leaves no way to finish both increments.
        def prune(_state, step, _next):
            return step.startswith("w1 reads")

        _, finding = checker.explore([START], counter_successors(locked=False), {}, goal=goal, prune=prune)
        self.assertIsNone(finding)


class Settlement(unittest.TestCase):
    def test_every_property_has_a_broken_variant(self):
        self.assertEqual(set(model.VARIANTS.values()), set(model.PROPERTIES))
        self.assertEqual(set(model.VARIANT_CHANGES), set(model.VARIANTS))
        self.assertEqual(set(model.HARM), set(model.PROPERTIES))

    def test_a_vote_committing_after_expiry_invalidates_the_dispatcher_plan(self):
        for status, field in ((model.PENDING, "community_tally"), (model.DISPUTED, "dispute_tally")):
            with self.subTest(status=status):
                state = model.State("mixed", status=status, dispute_case=status == model.DISPUTED,
                                    proposal=model.YES if status == model.DISPUTED else None)

                def take(actor, action, detail=None):
                    nonlocal state
                    step, state = next((step, after) for step, after in model.successors(state)
                                       if (step.actor, step.action) == (actor, action)
                                       and (detail is None or step.detail == detail))
                    return step

                take("clock", "vote_window_ends_with_pending_vote",
                     f"{field}: committed YES, after vote INCONCLUSIVE")
                self.assertEqual(take("d1", "read").call, ("finalize_resolution", model.YES))
                self.assertIsNone(take("d1", "call").result)
                take("voter", "vote_commits")
                self.assertIn("majority", take("d1", "acquire").result.error)
                self.assertEqual(take("d1", "commit").detail, "raised")
                self.assertEqual(take("d1", "read").call, ("escalate_to_admin_review",))
                take("d1", "call")
                take("d1", "commit")
                self.assertEqual(state.status, model.ADMIN_REVIEW)
                self.assertFalse(state.ledger)

    def test_the_trace_file_format_round_trips(self):
        trace = {"steps": [{"call": ["admin_backroll_market", ["s2", "s3"], False], "bets": ["s1"],
                            "text": "a, b", "result": None}]}
        text = checker.dump_trace(trace)
        self.assertEqual(json.loads(text), trace)
        self.assertIn('"bets": ["s1"]', text)


if __name__ == "__main__":
    unittest.main()
