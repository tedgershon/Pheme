"""A photo save reports the photo it replaced (#228).

The client deletes that photo's file from Storage, and only that file, so two
tabs never delete a photo the other is saving. The save is a compare-and-set
on ``avatar_revision``: of two saves that overlap, each reports the photo it
actually replaced, and no replaced photo goes unreported.
"""

import pytest
from conftest import ROLE_IDS

PROFILE = "/api/auth/profile"
ME = "/api/auth/me"
OLD = "https://cdn.test/avatars/user/avatar-old.png"
NEW = "https://cdn.test/avatars/user/avatar-new.png"
OTHER = "https://cdn.test/avatars/user/avatar-other.png"


@pytest.fixture
def profile(fixture_database):
    """The user's stored profile row, with a photo saved."""
    row = next(row for row in fixture_database.rows["profiles"] if row["id"] == ROLE_IDS["user"])
    saved = dict(row)
    row["avatar_url"] = OLD
    yield row
    row.clear()
    row.update(saved)


@pytest.mark.parametrize(
    ("payload", "stored", "replaced"),
    [
        ({"avatar_url": NEW}, NEW, OLD),
        ({"avatar_url": None}, None, OLD),
        ({"avatar_url": NEW, "display_name": "After"}, NEW, OLD),
        # Unchanged: nothing was replaced, so nothing may be deleted.
        ({"avatar_url": OLD}, OLD, None),
        ({"display_name": "After"}, OLD, None),
    ],
)
def test_a_save_reports_the_photo_it_replaced(as_role, profile, payload, stored, replaced):
    response = as_role("user").patch(PROFILE, json=payload)

    assert response.status_code == 200
    body = response.json()
    assert body["avatar_url"] == stored
    assert body["replaced_avatar_url"] == replaced
    assert profile["avatar_url"] == stored
    assert body["avatar_revision"] == profile["avatar_revision"] == int("avatar_url" in payload)


def test_removing_no_photo_reports_none(as_role, profile):
    profile["avatar_url"] = None

    body = as_role("user").patch(PROFILE, json={"avatar_url": None}).json()

    assert (body["avatar_url"], body["replaced_avatar_url"]) == (None, None)


def test_saves_in_turn_each_report_the_one_before(as_role, profile):
    """Another tab's save is what the next save replaces, not the photo it first saw."""
    client = as_role("user")

    replacing = client.patch(PROFILE, json={"avatar_url": NEW}).json()
    removing = client.patch(PROFILE, json={"avatar_url": None}).json()

    assert replacing["replaced_avatar_url"] == OLD
    assert removing["replaced_avatar_url"] == NEW
    assert profile["avatar_url"] is None


def overlap(fixture_database, monkeypatch, *winners):
    """Lands each of `winners` as another save between a photo save's read and its write."""
    table = fixture_database.table
    pending = list(winners)

    def racing_table(name):
        query = table(name)
        if name != "profiles":
            return query
        execute = query.execute

        def execute_after_another_save():
            if query.operation == "update" and pending:
                row = next(
                    row for row in fixture_database.rows["profiles"] if row["id"] == ROLE_IDS["user"]
                )
                row["avatar_url"] = pending.pop(0)
                row["avatar_revision"] += 1
            return execute()

        query.execute = execute_after_another_save
        return query

    monkeypatch.setattr(fixture_database, "table", racing_table)
    return pending


def test_a_save_overlapped_by_another_reports_the_photo_that_one_stored(
    as_role, profile, fixture_database, monkeypatch
):
    overlap(fixture_database, monkeypatch, OTHER)

    response = as_role("user").patch(PROFILE, json={"avatar_url": NEW, "display_name": "After"})

    assert response.status_code == 200
    body = response.json()
    # OTHER was saved last before this save, so this save replaced it; OLD was
    # replaced by the other save, which reported it.
    assert body["replaced_avatar_url"] == OTHER
    assert (body["avatar_url"], body["display_name"]) == (NEW, "After")
    assert profile["avatar_url"] == NEW


def test_a_save_that_keeps_losing_fails_without_writing(
    as_role, profile, fixture_database, monkeypatch
):
    winners = [f"https://cdn.test/avatars/user/avatar-{n}.png" for n in range(5)]
    overlap(fixture_database, monkeypatch, *winners)

    response = as_role("user").patch(PROFILE, json={"avatar_url": NEW, "display_name": "After"})

    assert response.status_code == 500
    assert response.json()["detail"]["code"] == "INTERNAL_ERROR"
    assert profile["avatar_url"] == winners[-1]
    assert profile["display_name"] != "After"


def test_a_refused_photo_save_writes_nothing(as_role, profile):
    response = as_role("user").patch(PROFILE, json={"avatar_url": NEW, "username": "testadmin"})

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "USERNAME_TAKEN"
    assert profile["avatar_url"] == OLD


def upload_url(revision, owner=ROLE_IDS["user"]):
    return f"https://cdn.test/storage/v1/object/public/avatars/{owner}/avatar-v{revision}-0123456789abcdef.png"


def test_an_upload_cannot_publish_after_removal_even_if_avatar_was_already_null(as_role, profile):
    profile["avatar_url"] = None
    client = as_role("user")

    removed = client.patch(PROFILE, json={"avatar_url": None})
    assert removed.json()["avatar_revision"] == 1
    stale = client.patch(PROFILE, json={"avatar_url": upload_url(0), "display_name": "Before removal"})

    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "AVATAR_CHANGED"
    assert profile["avatar_url"] is None
    assert profile["display_name"] != "Before removal"


def test_a_revision_conflict_that_occurs_during_the_write_rejects_the_upload(
    as_role, profile, fixture_database, monkeypatch,
):
    overlap(fixture_database, monkeypatch, OTHER)

    stale = as_role("user").patch(PROFILE, json={"avatar_url": upload_url(0)})

    assert stale.status_code == 409
    assert profile["avatar_url"] == OTHER


def test_a_fresh_upload_advances_the_revision_and_reports_the_replaced_photo(as_role, profile):
    response = as_role("user").patch(PROFILE, json={"avatar_url": upload_url(0)})

    assert response.status_code == 200
    assert response.json()["replaced_avatar_url"] == OLD
    assert response.json()["avatar_revision"] == 1
    assert profile["avatar_url"] == upload_url(0)
    assert as_role("user").get(ME).json()["avatar_revision"] == 1


def test_a_managed_upload_is_tied_to_the_callers_folder(as_role, profile):
    response = as_role("user").patch(PROFILE, json={"avatar_url": upload_url(0, ROLE_IDS["admin"])})

    assert response.status_code == 400
    assert profile["avatar_url"] == OLD
    assert profile["avatar_revision"] == 0


def test_an_old_editor_cannot_restore_a_legacy_file_after_removal(as_role, profile):
    client = as_role("user")
    legacy = f"https://cdn.test/storage/v1/object/public/avatars/{ROLE_IDS['user']}/avatar.png"

    assert client.patch(PROFILE, json={"avatar_url": legacy}).status_code == 200
    assert client.patch(PROFILE, json={"avatar_url": None}).status_code == 200

    assert client.patch(PROFILE, json={"avatar_url": legacy}).status_code == 409
    assert profile["avatar_url"] is None
