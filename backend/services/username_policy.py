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

Display names (#194) use the same terms, disguises and exceptions on a
comparison string: the name in lowercase without its spaces, periods,
underscores and hyphens, so a term also matches across them (``V e X``,
``v.e_x``). The comparison string is only compared, never stored. An
exception keeps its exact spelling there and may cross a separator only where
it has a space: ``vandyke`` clears ``VanDyke`` but not ``Van Dyke``, which
needs its own exception ``van dyke``, and ``mishit`` does not clear
``Mi Shit``. A username has no separators, so an exception with a space never
applies to one.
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

# Characters a display name may use between words; the comparison ignores them.
SEPARATORS = frozenset(" ._-")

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


def comparison_string(name: str) -> tuple[str, frozenset[int]]:
    """``name`` in lowercase without separators, and where its words meet.

    Each boundary is the index in the comparison string of the first character
    after a run of separators, other than at either end.
    """
    compact: list[str] = []
    boundaries = set()
    for char in name.lower():
        if char in SEPARATORS:
            if compact:
                boundaries.add(len(compact))
        else:
            compact.append(char)
    boundaries.discard(len(compact))
    return "".join(compact), frozenset(boundaries)


class TermMatcher:
    """Finds prohibited terms in a username or display name, outside the approved exceptions."""

    def __init__(self, terms: Iterable[str], exceptions: Iterable[str] = ()):
        self._terms = tuple(sorted(set(terms)))
        for word in self._terms:
            if not re.fullmatch(r"[a-z]+", word):
                raise ValueError(f"A prohibited term must be lowercase letters: {word!r}")
        # Each exception as its letters and the offsets where its words meet.
        self._exceptions: list[tuple[str, frozenset[int]]] = []
        for word in sorted(set(exceptions)):
            if not re.fullmatch(r"[a-z]+( [a-z]+)*", word):
                raise ValueError(f"An exception must be lowercase words: {word!r}")
            parts = word.split(" ")
            offsets = {sum(len(part) for part in parts[:i]) for i in range(1, len(parts))}
            self._exceptions.append(("".join(parts), frozenset(offsets)))
        # A quick first pass: most names contain nothing close to a term.
        self._screen = re.compile("|".join(f"(?:{_loose_pattern(t)})" for t in self._terms))

    def _matches(self, text: str) -> set[tuple[int, int]]:
        """The spans of every readable occurrence of every term."""
        spans = set()
        for term in self._terms:
            for start in range(len(text)):
                for end, roles in _readings(term, text, start):
                    if _readable(roles):
                        spans.add((start, end))
        return spans

    def _excepted(self, text: str, boundaries: frozenset[int]) -> list[tuple[int, int]]:
        """Spans spelled exactly as an exception, with separators only at its spaces."""
        spans = []
        for letters, offsets in self._exceptions:
            at = text.find(letters)
            while at != -1:
                inside = {b - at for b in boundaries if at < b < at + len(letters)}
                if inside == offsets:
                    spans.append((at, at + len(letters)))
                at = text.find(letters, at + 1)
        return spans

    def contains_prohibited_term(self, name: str) -> bool:
        """Whether the name contains a term that no exception covers."""
        text, boundaries = comparison_string(name)
        if not self._terms or not self._screen.search(text):
            return False
        spans = self._matches(text)
        # Judge each occurrence by its shortest spelling, so that padding past
        # the end of an exception (``convexx``) does not undo the exception.
        shortest = [
            (start, end)
            for start, end in spans
            if not any(
                (s, e) != (start, end) and start <= s and e <= end for s, e in spans
            )
        ]
        excepted = self._excepted(text, boundaries)
        return any(
            not any(a <= start and end <= b for a, b in excepted) for start, end in shortest
        )


TERMS = username_terms.PROFANITY + username_terms.SLURS

PROHIBITED_TERMS = TermMatcher(TERMS, username_terms.EXCEPTIONS)

# The username exceptions, plus spellings with spaces that only a display name
# can have.
PROHIBITED_DISPLAY_NAME_TERMS = TermMatcher(
    TERMS, username_terms.EXCEPTIONS + username_terms.DISPLAY_NAME_EXCEPTIONS
)
