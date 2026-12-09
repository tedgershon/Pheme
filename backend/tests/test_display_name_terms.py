"""Display names may not contain profanity or slurs (#194).

The rule reuses the username terms, disguises and exceptions (#191) on the
name with its spaces, periods, underscores and hyphens ignored. As in
``test_username_terms.py``, the matcher cases use the made-up terms ``vex`` and
``zot``; the production list is tested without spelling its terms out here.
"""

import pytest
from conftest import ROLE_IDS
from test_username_terms import LEGITIMATE, NUMBERED, TERMS, disguise

from routers import auth
from services import username_terms
from services.username_policy import (
    PROHIBITED_DISPLAY_NAME_TERMS,
    PROHIBITED_TERMS,
    TermMatcher,
    comparison_string,
)

PROFILE = "/api/auth/profile"
REFUSED = "Choose a different display name. Display names can't contain profanity or slurs."
USERNAME_REFUSED = "Choose a different username. Usernames can't contain profanity or slurs."

# ``Liv Exeter`` joins into ``livexeter``: a test-only name exception at the
# boundary between its two words.
SYNTHETIC = TermMatcher(["vex", "zot"], ["convex", "liv exeter"])


def test_the_comparison_string_drops_separators_and_records_word_boundaries():
    assert comparison_string("  V.e_x -- Y ") == ("vexy", frozenset({1, 2, 3}))
    assert comparison_string("Casey") == ("casey", frozenset())


@pytest.mark.parametrize(
    "name",
    [
        "V e X",
        "v.e_x",
        "xxV-3_xx283",  # a digit for e, across separators
        "V-e-e-e-X",  # a repeated letter
        "v 2 e 8 x",  # digits inserted between letters
        "Ve 2017 X",
        "Mr Vex",
        "Convexity Vex",
        "z.0.t",
        "Z_o_7",
    ],
)
def test_a_term_is_found_inside_words_and_across_separators(name):
    assert SYNTHETIC.contains_prohibited_term(name)


@pytest.mark.parametrize(
    "name", ["Vertex Smith", "Liz 2007", "V.R. Exton", "Casey", "Liv Exeter", "Convex-Hull", "Convex Zo"]
)
def test_lookalikes_numbers_and_approved_spellings_are_allowed(name):
    assert not SYNTHETIC.contains_prohibited_term(name)


@pytest.mark.parametrize(
    "name",
    [
        "Liv Exeter V.E.X",  # a second occurrence outside the exception
        "V.E.X Liv Exeter",
        "Liv Exeter Zot",
        "LivExeter",  # the exception needs its word boundary
        "Liv E Xeter",  # and no other
        "Liv Ex.eter",
        "Con Vex",  # a one-word exception cannot cross a separator
        "Con-vex",
    ],
)
def test_an_exception_covers_only_its_spelling_and_boundary(name):
    assert SYNTHETIC.contains_prohibited_term(name)


@pytest.mark.parametrize("exception", ["Liv Exeter", "liv  exeter", "liv-exeter", " liv"])
def test_an_exception_must_be_lowercase_words_and_single_spaces(exception):
    with pytest.raises(ValueError):
        TermMatcher(["vex"], [exception])


# The production list.


def spaced(term: str) -> str:
    return " ".join(term.upper())


@pytest.mark.parametrize("term", TERMS)
def test_every_listed_term_is_refused_across_separators_and_disguised(term):
    for name in (term.title(), spaced(term), ".".join(term), f"Mr {term}-face", "-".join(disguise(term))):
        assert PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(name), name


# Ordinary full names whose join spells a term, each cleared by an entry in
# DISPLAY_NAME_EXCEPTIONS.
CROSS_WORD_NAMES = [
    "Marco Ong", "Nico Onofrio", "Rocco Oneal", "Andy Kelly", "Mandy Kennedy", "Cindy Kerr",
    "Diego Okafor", "Hugo Okada", "Pooja Patel", "Puja Park",
    "Raja Price", "Anja Park", "Katja Price", "Maja Phillips", "Sonja Phillips", "Tanja Parker",
    "Raj Apte", "Pooja Apte", "Nick Ikeda", "Nicki Ikeda", "Nicki Kelly", "Niki Kemp",
    "Vicki Kent", "Yuki Kerr", "Deepak Iyer", "Deepak Kim", "Pierre Tardif", "Brett Tardif",
    "Chris Hitchcock", "Josh Hitchcock", "Josh Ito", "Yash Itoh", "James Luther",
    "Lars Lutz", "Chris Pickett", "Thomas Pickering", "Matt Watson", "Scott Waters",
    "Kurt Watkins", "Robert Watts", "Ewan Kim", "Rowan Kim",
]


@pytest.mark.parametrize("name", CROSS_WORD_NAMES)
def test_full_names_that_spell_a_term_across_the_boundary_are_allowed(name):
    assert not PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(name)
    # They need the boundary: joined, the term is there.
    assert PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(name.replace(" ", ""))


@pytest.mark.parametrize("exception", username_terms.DISPLAY_NAME_EXCEPTIONS)
def test_every_display_name_exception_is_allowed_but_not_beside_a_term(exception):
    assert not PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(exception)
    assert PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(f"{exception} {spaced(TERMS[0])}")
    assert PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(f"{TERMS[-1]}-{exception}")


def test_display_name_exceptions_are_separate_from_username_exceptions():
    assert not set(username_terms.DISPLAY_NAME_EXCEPTIONS) & set(username_terms.EXCEPTIONS)
    assert all(" " in word for word in username_terms.DISPLAY_NAME_EXCEPTIONS)
    assert all(" " not in word for word in username_terms.EXCEPTIONS)
    # A username has no separators, so a display-name exception never helps one.
    for name in CROSS_WORD_NAMES:
        joined = name.replace(" ", "").lower()
        assert PROHIBITED_TERMS.contains_prohibited_term(joined), joined


@pytest.mark.parametrize("word", LEGITIMATE + NUMBERED)
def test_names_allowed_as_usernames_are_allowed_as_display_names(word):
    assert not PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(word.title())


@pytest.mark.parametrize(
    "word", ["Scunthorpe United", "Raccoon-Fan", "Mr. Tycoon", "Josh 2017", "ash_1997", "VanDyke", "Dick Van Dyke"]
)
def test_one_word_exceptions_still_clear_a_term_inside_a_word(word):
    assert not PROHIBITED_DISPLAY_NAME_TERMS.contains_prohibited_term(word)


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
    monkeypatch.setattr(auth, "PROHIBITED_DISPLAY_NAME_TERMS", SYNTHETIC)


def assert_refused(response, message=REFUSED):
    assert response.status_code == 400
    detail = response.json()["detail"]
    assert (detail["code"], detail["message"]) == ("VALIDATION_FAILED", message)


@pytest.mark.usefixtures("synthetic_terms")
def test_an_edit_with_a_prohibited_display_name_writes_nothing_until_a_valid_retry(as_role, own_profile):
    before = dict(own_profile)

    refused = as_role("user").patch(PROFILE, json={
        "username": "casey2026",
        "display_name": "xxV-3_xx283",
        "equipped_badges": {},
        "avatar_url": "https://example.com/new.png",
    })

    assert_refused(refused)
    assert own_profile == before

    retry = as_role("user").patch(PROFILE, json={"username": "casey2026", "display_name": "Liv Exeter"})

    assert retry.status_code == 200
    assert (retry.json()["username"], retry.json()["display_name"]) == ("casey2026", "Liv Exeter")


@pytest.mark.usefixtures("synthetic_terms")
def test_setup_with_a_prohibited_display_name_stays_incomplete_until_a_valid_retry(as_role, own_profile):
    own_profile.update(username="user123", username_confirmed_at=None, display_name=None)

    refused = as_role("user").post(PROFILE, json={"username": "casey2026", "display_name": "v.e_x"})

    assert_refused(refused)
    assert (own_profile["username"], own_profile["display_name"]) == ("user123", None)
    assert own_profile["username_confirmed_at"] is None
    assert as_role("user").get("/api/auth/me").json()["username_confirmed"] is False

    retry = as_role("user").post(PROFILE, json={"username": "casey2026", "display_name": "Casey V"})

    assert retry.status_code == 201
    body = retry.json()
    assert (body["username"], body["display_name"], body["username_confirmed"]) == ("casey2026", "Casey V", True)


@pytest.mark.usefixtures("synthetic_terms")
@pytest.mark.parametrize("method", ["POST", "PATCH"])
def test_the_username_is_reported_before_the_display_name(as_role, own_profile, method):
    client = as_role("user")

    both = client.request(method, PROFILE, json={"username": "v3xer", "display_name": "V e X"})
    assert_refused(both, USERNAME_REFUSED)

    name_only = client.request(method, PROFILE, json={"username": "casey2026", "display_name": "V e X"})
    assert_refused(name_only)
    assert own_profile["username"] == "testuser"

    fixed = client.request(method, PROFILE, json={"username": "casey2026", "display_name": "Casey"})
    assert fixed.status_code == (201 if method == "POST" else 200)


def test_a_valid_name_keeps_its_case_and_punctuation_and_need_not_be_unique(as_role, own_profile, fixture_database):
    shared = "  Mary-Jane   O.Neil_X "

    mine = as_role("user").patch(PROFILE, json={"display_name": shared})
    theirs = as_role("admin").patch(PROFILE, json={"display_name": shared})

    assert (mine.status_code, theirs.status_code) == (200, 200)
    assert mine.json()["display_name"] == theirs.json()["display_name"] == "Mary-Jane O.Neil_X"
    admin = next(row for row in fixture_database.rows["profiles"] if row["id"] == ROLE_IDS["admin"])
    admin["display_name"] = "Test admin"


@pytest.mark.usefixtures("synthetic_terms")
def test_an_unchanged_name_is_not_checked_again_and_can_be_cleared(as_role, own_profile):
    """A name saved before a term was added still saves with other fields."""
    own_profile.update(display_name="Old Vex")
    client = as_role("user")

    badges = client.patch(PROFILE, json={"equipped_badges": {}})
    same = client.patch(PROFILE, json={"display_name": "  Old   Vex ", "equipped_badges": {}})
    setup = client.post(PROFILE, json={"username": "testuser", "display_name": "Old Vex"})
    assert (badges.status_code, same.status_code, setup.status_code) == (200, 200, 201)
    assert own_profile["display_name"] == "Old Vex"

    # Any other spelling is a change, and is checked.
    assert_refused(client.patch(PROFILE, json={"display_name": "old vex"}))

    for cleared in (None, "   "):
        own_profile.update(display_name="Old Vex")
        response = client.patch(PROFILE, json={"display_name": cleared})
        assert response.status_code == 200
        assert own_profile["display_name"] is None


@pytest.mark.parametrize("method", ["POST", "PATCH"])
@pytest.mark.parametrize("terms", [username_terms.PROFANITY, username_terms.SLURS])
def test_the_production_list_guards_both_save_paths(as_role, own_profile, method, terms):
    for term in terms[:3]:
        response = as_role("user").request(
            method, PROFILE, json={"username": "casey2026", "display_name": f"Casey {spaced(term)}"}
        )

        assert_refused(response)
        assert (own_profile["username"], own_profile["display_name"]) == ("testuser", "Test user")


@pytest.mark.parametrize("method", ["POST", "PATCH"])
@pytest.mark.parametrize("name", ["Pooja Patel", "Matt Watson", "Josh 2017", "Scunthorpe"])
def test_ordinary_names_are_saved(as_role, own_profile, method, name):
    response = as_role("user").request(method, PROFILE, json={"username": "testuser", "display_name": name})

    assert response.status_code == (201 if method == "POST" else 200)
    assert own_profile["display_name"] == name
