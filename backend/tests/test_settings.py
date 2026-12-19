"""Settings files written before a setting was retired still load."""

import pytest
from pydantic import ValidationError

from config import Settings


@pytest.fixture
def env_file(tmp_path, monkeypatch):
    monkeypatch.delenv("SUPABASE_URL", raising=False)

    def write(text):
        path = tmp_path / ".env"
        path.write_text(text, encoding="utf-8")
        return path

    return write


def test_the_retired_jwt_secret_is_ignored(env_file, monkeypatch):
    # Older local setup wrote it to backend/.env, and the browser tests passed it in the environment.
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "old-local-secret")
    settings = Settings(_env_file=env_file("supabase_url=http://127.0.0.1:45321\nsupabase_jwt_secret=old-local-secret\n"))
    assert settings.supabase_url == "http://127.0.0.1:45321"
    assert "supabase_jwt_secret" not in settings.model_dump()


def test_other_unknown_settings_are_still_refused(env_file):
    with pytest.raises(ValidationError, match="supabase_jwt_secrets"):
        Settings(_env_file=env_file("supabase_jwt_secrets=typo\n"))
