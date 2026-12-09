"""Save-time check that a username contains no prohibited term (#191).

A username is already 3 to 20 lowercase ASCII letters or digits when it gets
here, so the only disguises left are made with letters and digits. A term
matches anywhere in the username, with any letters or digits around it, when
each of its letters appears in order as:

* the letter itself, repeated any number of times (``veeex``);
* a digit that reads as that letter (``0`` o, ``1`` i or l, ``3`` e, ``4`` a,
  ``5`` s, ``6`` g, ``7`` t, ``8`` b, ``9`` g), next to a letter of the match
  (``v3x``);
* or a mix of both (``ve3ex``);

with any digits inserted between two letters of the match (``v2e8x``).

The two "next to a letter" conditions keep numbers readable as numbers: in
``josh2017`` or ``ash1997`` the digits are a year, not ``shit``, and a run of
digits such as ``user455`` never spells a term. Matching is deterministic:
the same username and list always give the same answer.

An exception is an exact spelling, such as ``scunthorpe``. It clears a match
that lies wholly inside it, and nothing else in the username.
"""

import re
from collections.abc import Iterable, Iterator

from services import username_terms

DIGIT_LETTERS = {
    "0": "o",
    "1": "il",
    "3": "e",
    "4": "a",
    "5": "s",
    "6": "g",
    "7": "t",
    "8": "b",
    "9": "g",
}

# What each character of a match stands for: a letter of the term, a digit
# read as that letter, or a digit inserted between letters.
_LETTER, _DIGIT_AS_LETTER, _INSERTED = "L", "S", "N"


def _reads_as(char: str, letter: str) -> bool:
    return char == letter or letter in DIGIT_LETTERS.get(char, "")


def _readings(term: str, text: str, start: int) -> Iterator[tuple[int, tuple[str, ...]]]:
    """Every way ``text`` spells ``term`` from ``start``: the end and each character's role."""

    def spell(index: int, pos: int, roles: tuple[str, ...]):
        letter = term[index]
        while pos < len(text) and _reads_as(text[pos], letter):
            roles += (_LETTER if text[pos] == letter else _DIGIT_AS_LETTER,)
            pos += 1
            if index + 1 == len(term):
                yield pos, roles
                continue
            # The next letter may follow at once or after inserted digits.
            gap = pos
            while True:
                yield from spell(index + 1, gap, roles + (_INSERTED,) * (gap - pos))
                if gap < len(text) and text[gap].isdigit():
                    gap += 1
                else:
                    break

    yield from spell(0, start, ())


def _readable(roles: tuple[str, ...]) -> bool:
    """Whether every digit in a reading sits where it reads as part of a word."""
    if _LETTER not in roles:
        return False
    for index, role in enumerate(roles):
        before = roles[index - 1] if index > 0 else None
        after = roles[index + 1] if index + 1 < len(roles) else None
        # A digit read as a letter must touch a letter.
        if role == _DIGIT_AS_LETTER and _LETTER not in (before, after):
            return False
        # Inserted digits must run from one letter to another.
        if role == _INSERTED:
            run_start = index
            while roles[run_start - 1] == _INSERTED:
                run_start -= 1
            run_end = index
            while roles[run_end + 1] == _INSERTED:
                run_end += 1
            if roles[run_start - 1] != _LETTER or roles[run_end + 1] != _LETTER:
                return False
    return True


def _loose_pattern(term: str) -> str:
    """A regex that matches every reading of ``term`` and some unreadable ones."""
    classes = []
    for letter in term:
        digits = "".join(digit for digit, letters in DIGIT_LETTERS.items() if letter in letters)
        classes.append(f"[{letter}{digits}]+")
    return r"\d*".join(classes)


class UsernameTermMatcher:
    """Finds prohibited terms in a username, outside the approved exceptions."""

    def __init__(self, terms: Iterable[str], exceptions: Iterable[str] = ()):
        self._terms = tuple(sorted(set(terms)))
        self._exceptions = tuple(sorted(set(exceptions)))
        for word in self._terms:
            if not re.fullmatch(r"[a-z]+", word):
                raise ValueError(f"A prohibited term must be lowercase letters: {word!r}")
        # A quick first pass: most usernames contain nothing close to a term.
        self._screen = re.compile("|".join(f"(?:{_loose_pattern(t)})" for t in self._terms))

    def _matches(self, username: str) -> set[tuple[int, int]]:
        """The spans of every readable occurrence of every term."""
        spans = set()
        for term in self._terms:
            for start in range(len(username)):
                for end, roles in _readings(term, username, start):
                    if _readable(roles):
                        spans.add((start, end))
        return spans

    def _excepted(self, username: str) -> list[tuple[int, int]]:
        spans = []
        for word in self._exceptions:
            at = username.find(word)
            while at != -1:
                spans.append((at, at + len(word)))
                at = username.find(word, at + 1)
        return spans

    def contains_prohibited_term(self, username: str) -> bool:
        """Whether the username contains a term that no exception covers."""
        username = username.lower()
        if not self._terms or not self._screen.search(username):
            return False
        spans = self._matches(username)
        # Judge each occurrence by its shortest spelling, so that padding past
        # the end of an exception (``convexx``) does not undo the exception.
        shortest = [
            (start, end)
            for start, end in spans
            if not any(
                (s, e) != (start, end) and start <= s and e <= end for s, e in spans
            )
        ]
        excepted = self._excepted(username)
        return any(
            not any(a <= start and end <= b for a, b in excepted) for start, end in shortest
        )


PROHIBITED_TERMS = UsernameTermMatcher(
    username_terms.PROFANITY + username_terms.SLURS, username_terms.EXCEPTIONS
)
