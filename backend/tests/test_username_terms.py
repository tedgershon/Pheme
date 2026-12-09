"""Usernames may not contain profanity or slurs (#191).

The matcher tests use the made-up terms ``vex`` and ``zot`` so the cases are
readable; the production list is tested without spelling its terms out here.
"""

import pytest
from conftest import ROLE_IDS

from routers import auth
from services import username_terms
from services.username_policy import (
    DIGIT_LETTERS,
    PROHIBITED_TERMS,
    UsernameTermMatcher,
)

PROFILE = "/api/auth/profile"
REFUSED = "Choose a different username. Usernames can't contain profanity or slurs."

SYNTHETIC = UsernameTermMatcher(["vex", "zot"], ["convex"])


@pytest.mark.parametrize(
    "username",
    [
        "vex",
        "xxxvexxx283",  # letters and digits around the term
        "xxv3xxx283",  # 3 for e
        "veeeex",  # a repeated letter
        "vvvexxx",
        "v2e8x",  # digits inserted between letters
        "ve2017x",
        "vv2e3xx",  # all three at once
        "4v33x9",
        "z0t",
        "zo7",
        "z0o7",
        "VEX",
    ],
)
def test_a_term_is_found_anywhere_and_through_disguises(username):
    assert SYNTHETIC.contains_prohibited_term(username)


@pytest.mark.parametrize(
    "username",
    [
        "vertex",  # the letters, but not in a row
        "vortex",
        "xev",
        "vx",
        "v3",
        "ve",
        # A digit reads as a letter only beside a letter of the match, and
        # inserted digits only run between two letters: these are numbers.
        "liz07",
        "liz2007",
        "z2007",
        "v23x",
        "user123",
    ],
)
def test_lookalikes_and_numbers_are_not_terms(username):
    assert not SYNTHETIC.contains_prohibited_term(username)


@pytest.mark.parametrize("username", ["convex", "convex99", "myconvex", "convexx"])
def test_an_exception_clears_the_term_inside_it(username):
    assert not SYNTHETIC.contains_prohibited_term(username)


@pytest.mark.parametrize(
    "username",
    [
        "convexvex",  # a second occurrence outside the exception
        "vexconvex",
        "convexzot",  # another term
        "convexv3x",
        "c0nvex",  # an exception is an exact spelling
        "conveex",
    ],
)
def test_an_exception_does_not_clear_anything_else(username):
    assert SYNTHETIC.contains_prohibited_term(username)


def test_a_term_must_be_lowercase_letters():
    with pytest.raises(ValueError):
        UsernameTermMatcher(["v3x"])


# The production list.

TERMS = username_terms.PROFANITY + username_terms.SLURS


def disguise(term: str) -> str:
    """The term with its first letter repeated, a digit inserted after it and,
    where a later letter sits between two letters, that letter as a digit."""
    letters = list(term)
    for index in range(2, len(letters) - 1):
        digit = next((d for d, reads in DIGIT_LETTERS.items() if letters[index] in reads), None)
        if digit:
            letters[index] = digit
            break
    return f"x{letters[0]}{letters[0]}2{''.join(letters[1:])}9"


def test_the_list_is_versioned_and_covers_profanity_and_slurs():
    assert isinstance(username_terms.VERSION, int) and username_terms.VERSION >= 1
    assert username_terms.PROFANITY and username_terms.SLURS
    assert not set(username_terms.PROFANITY) & set(username_terms.SLURS)


@pytest.mark.parametrize("term", TERMS)
def test_every_listed_term_is_refused_plain_embedded_and_disguised(term):
    for username in (term, f"a{term}9", disguise(term)):
        assert PROHIBITED_TERMS.contains_prohibited_term(username), username


@pytest.mark.parametrize("word", username_terms.EXCEPTIONS)
def test_every_exception_is_allowed_but_not_beside_a_term(word):
    assert not PROHIBITED_TERMS.contains_prohibited_term(word)
    assert PROHIBITED_TERMS.contains_prohibited_term(word + TERMS[0])
    assert PROHIBITED_TERMS.contains_prohibited_term(TERMS[-1] + word)


# Names and ordinary words that contain a short term, or come close to one.
LEGITIMATE = [
    "scunthorpe", "yamashita", "matsushita", "kinoshita", "yoshitaka", "kshitij",
    "shital", "shiitake", "dickens", "hancock", "hitchcock", "peacock", "cocktail",
    "cassandra", "cassidy", "classic", "passport", "assistant", "bassist",
    "massachusetts", "glass", "snigger", "niggle", "nigeria", "niger", "raccoon",
    "cocoon", "tycoon", "japan", "japanese", "pakistani", "spicy", "spicer",
    "conspicuous", "despicable", "auspicious", "squawk", "vandyke", "retardant",
    "pussycat", "swanky", "analysis", "cumulative", "sussex", "therapist", "document",
    "constitution", "titanic", "mississippi", "pissarro", "faggin", "fagan",
    "whitehouse", "shirt", "shift", "hashtag", "krishna", "bishop", "twitch",
    "dumbbell", "jackson", "jackpot", "kitchen", "chinese", "beanie", "skunk",
]

# A name or word followed by a number, as people often choose.
NUMBERED = ["josh2017", "josh17", "ash1997", "trish1987", "yash17", "rishi2024",
            "tashi07", "harsh1", "mai1999", "ali4", "cmu2026", "tartan42", "scotty7"]


@pytest.mark.parametrize("username", LEGITIMATE + NUMBERED)
def test_legitimate_names_and_numbered_handles_are_allowed(username):
    assert not PROHIBITED_TERMS.contains_prohibited_term(username)


def test_suggested_usernames_are_allowed():
    """Accounts start with ``user<number>`` from a counter (#160)."""
    refused = [f"user{n}" for n in range(1, 100_000) if PROHIBITED_TERMS.contains_prohibited_term(f"user{n}")]
    assert refused == []


# The save path: first sign-in (POST) and Edit profile (PATCH).


@pytest.fixture
def own_profile(fixture_database, test_profiles):
    """The user's profile row, restored after the test."""
    row = next(row for row in fixture_database.rows["profiles"] if row["id"] == ROLE_IDS["user"])
    saved = dict(row)
    yield row
    row.clear()
    row.update(saved)


@pytest.fixture
def synthetic_terms(monkeypatch):
    monkeypatch.setattr(auth, "PROHIBITED_TERMS", SYNTHETIC)


def assert_refused(response):
    assert response.status_code == 400
    detail = response.json()["detail"]
    assert (detail["code"], detail["message"]) == ("VALIDATION_FAILED", REFUSED)


@pytest.mark.usefixtures("synthetic_terms")
def test_setup_refuses_a_term_and_stays_incomplete_until_a_valid_retry(as_role, own_profile):
    own_profile.update(username="user123", username_confirmed_at=None)

    refused = as_role("user").post(PROFILE, json={"username": "xxv3xxx283", "display_name": "Casey"})

    assert_refused(refused)
    assert own_profile["username"] == "user123"
    assert own_profile["username_confirmed_at"] is None
    assert own_profile["display_name"] != "Casey"
    assert as_role("user").get("/api/auth/me").json()["username_confirmed"] is False

    retry = as_role("user").post(PROFILE, json={"username": "xxv3yyy283"})

    assert retry.status_code == 201
    assert (retry.json()["username"], retry.json()["username_confirmed"]) == ("xxv3yyy283", True)


@pytest.mark.usefixtures("synthetic_terms")
def test_a_rename_refuses_a_term_and_keeps_the_old_username_until_a_valid_retry(as_role, own_profile):
    refused = as_role("user").patch(PROFILE, json={"username": "V2E8X", "display_name": "Casey"})

    assert_refused(refused)
    assert own_profile["username"] == "testuser"
    assert own_profile["display_name"] != "Casey"

    retry = as_role("user").patch(PROFILE, json={"username": "v2e8y"})

    assert retry.status_code == 200
    assert retry.json()["username"] == "v2e8y"


@pytest.mark.parametrize("method", ["POST", "PATCH"])
@pytest.mark.parametrize("terms", [username_terms.PROFANITY, username_terms.SLURS])
def test_the_production_list_guards_both_save_paths(as_role, own_profile, method, terms):
    for term in terms[:3]:
        response = as_role("user").request(method, PROFILE, json={"username": disguise(term)})

        assert_refused(response)
        assert own_profile["username"] == "testuser"


@pytest.mark.parametrize("method", ["POST", "PATCH"])
@pytest.mark.parametrize("username", ["josh2017", "user98765", "scunthorpe"])
def test_safe_usernames_with_digits_or_close_spellings_are_saved(as_role, own_profile, method, username):
    response = as_role("user").request(method, PROFILE, json={"username": username})

    assert response.status_code == (201 if method == "POST" else 200)
    assert own_profile["username"] == username


@pytest.mark.usefixtures("synthetic_terms")
def test_an_unchanged_username_is_not_checked_again(as_role, own_profile):
    """A name saved before a term was added still saves with other fields."""
    own_profile.update(username="oldvex")

    display = as_role("user").patch(PROFILE, json={"display_name": "Scotty"})
    same = as_role("user").patch(PROFILE, json={"username": "OldVex", "display_name": "Dog"})
    setup = as_role("user").post(PROFILE, json={"username": "oldvex"})

    assert (display.status_code, same.status_code, setup.status_code) == (200, 200, 201)
    assert own_profile["username"] == "oldvex"
