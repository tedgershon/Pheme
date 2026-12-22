from conftest import ROLE_IDS


def test_notification_pages_keep_tied_timestamps_in_stable_owner_scoped_order(as_role, fixture_database):
    user_id = ROLE_IDS["user"]
    rows = fixture_database.rows["notifications"]
    timestamp = "2026-12-01T00:00:00+00:00"
    added = [
        fixture_database.table("notifications").insert({
            "id": notification_id,
            "user_id": owner,
            "created_at": created_at,
            "type": "system",
            "title": notification_id,
            "body": "body",
            "is_read": False,
        }).execute().data[0]
        for notification_id, owner, created_at in [
            ("n01", user_id, timestamp),
            ("n02", ROLE_IDS["admin"], timestamp),
            ("n03", user_id, timestamp),
            ("newest", user_id, "2026-12-02T00:00:00+00:00"),
            ("n04", user_id, timestamp),
            ("n05", user_id, timestamp),
            ("n06", user_id, timestamp),
        ]
    ]
    try:
        client = as_role("user")
        menu = client.get("/api/notifications?limit=20")
        pages = [
            client.get(f"/api/notifications?limit=2&offset={offset}")
            for offset in range(0, 5, 2)
        ]

        assert menu.status_code == 200
        assert all(page.status_code == 200 for page in pages)
        menu_ids = [notification["id"] for notification in menu.json()]
        page_ids = [notification["id"] for page in pages for notification in page.json()]
        assert menu_ids == ["newest", "n06", "n05", "n04", "n03", "n01"]
        assert page_ids == menu_ids
        assert len(page_ids) == len(set(page_ids))
    finally:
        for row in added:
            rows.remove(row)
