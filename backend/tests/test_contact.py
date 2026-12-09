"""Public contact form (#167): validation, SMTP delivery, abuse limits, and that
the private recipient never reaches a response or a Sentry event."""

import json
import smtplib
from typing import ClassVar

import pytest

from config import Settings
from services import contact_delivery
from services.contact_delivery import (
    ContactDeliveryError,
    ContactLimiter,
    ContactSubmission,
    SlidingWindowLimiter,
    SmtpContactMailer,
    build_notification,
    get_contact_limiter,
    get_contact_mailer,
)

RECIPIENT = "operator-inbox@example.test"
SENDER = "Pheme contact form <sender@example.test>"
REQUESTER = "requester@example.test"


def contact_settings(**overrides) -> Settings:
    values = {
        "contact_recipient": RECIPIENT,
        "contact_sender": SENDER,
        "contact_smtp_host": "smtp.example.test",
        "contact_smtp_port": 587,
        "contact_smtp_username": "smtp-user",
        "contact_smtp_password": "smtp-password",
        "contact_smtp_security": "starttls",
        **overrides,
    }
    return Settings(**values)


class FakeSMTP:
    """Records one SMTP session; ``failure`` is raised from send_message."""

    sessions: ClassVar[list["FakeSMTP"]] = []
    failure: ClassVar[BaseException | None] = None

    def __init__(self, host, port, timeout=None, context=None):
        self.host, self.port, self.timeout, self.context = host, port, timeout, context
        self.tls = context is not None
        self.login_as = None
        self.messages = []
        FakeSMTP.sessions.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def starttls(self, context=None):
        self.tls = True

    def login(self, username, _password):
        self.login_as = username

    def send_message(self, message):
        if FakeSMTP.failure is not None:
            raise FakeSMTP.failure
        self.messages.append(message)
        return {}


@pytest.fixture
def fake_smtp(monkeypatch):
    FakeSMTP.sessions, FakeSMTP.failure = [], None
    monkeypatch.setattr(contact_delivery.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(contact_delivery.smtplib, "SMTP_SSL", FakeSMTP)
    return FakeSMTP


@pytest.fixture
def contact_api(app_client):
    """The API with real SMTP delivery (to FakeSMTP) and a fresh limiter."""
    import main

    overrides = main.app.dependency_overrides
    previous = overrides.copy()

    def configure(settings=None, limiter=None):
        mailer = SmtpContactMailer(settings or contact_settings())
        shared_limiter = limiter or ContactLimiter(client_limit=5, overall_limit=30)
        overrides[get_contact_mailer] = lambda: mailer
        overrides[get_contact_limiter] = lambda: shared_limiter
        return app_client

    yield configure
    overrides.clear()
    overrides.update(previous)


def body(**fields):
    return {"reply_to": REQUESTER, "request_type": "support", "message": "How do I reset my streak?", **fields}


def test_accepted_request_reaches_the_inbox_with_reply_to_the_requester(contact_api, fake_smtp):
    response = contact_api().post("/api/contact", json=body(request_type="privacy", message="  What do you store?  "))

    assert response.status_code == 200
    assert response.json() == {"status": "received"}
    assert RECIPIENT not in response.text
    [session] = fake_smtp.sessions
    assert (session.host, session.port, session.tls, session.login_as) == ("smtp.example.test", 587, True, "smtp-user")
    [message] = session.messages
    assert message["Subject"] == "Pheme privacy request"
    assert message["From"] == SENDER
    assert message["To"] == RECIPIENT
    assert message["Reply-To"] == REQUESTER
    text = message.get_content()
    assert "Request type: Privacy" in text
    assert text.rstrip().endswith("What do you store?")
    assert response.headers["x-request-id"] in text


def test_ssl_port_uses_an_implicit_tls_connection(contact_api, fake_smtp):
    response = contact_api(contact_settings(contact_smtp_port=465, contact_smtp_security="ssl")).post(
        "/api/contact", json=body()
    )
    assert response.status_code == 200
    [session] = fake_smtp.sessions
    assert session.port == 465 and session.context is not None


@pytest.mark.parametrize(
    "request_type,subject",
    [
        ("support", "Pheme support request"),
        ("privacy", "Pheme privacy request"),
        ("account_deletion", "Pheme account deletion request"),
    ],
)
def test_subject_names_the_request_type(request_type, subject):
    submission = ContactSubmission(reply_to=REQUESTER, request_type=request_type, message="Hello")
    message = build_notification(submission, sender=SENDER, recipient=RECIPIENT)
    assert message["Subject"] == subject
    deletion_note = "send a confirmation request" in message.get_content()
    assert deletion_note == (request_type == "account_deletion")


def test_honeypot_submission_is_answered_but_never_sent(contact_api, fake_smtp):
    response = contact_api().post("/api/contact", json=body(website="https://spam.example"))
    assert response.status_code == 200
    assert response.json() == {"status": "received"}
    assert fake_smtp.sessions == []


@pytest.mark.parametrize(
    "fields,field",
    [
        ({"reply_to": "not-an-address"}, "body.reply_to"),
        ({"reply_to": f"{REQUESTER}\r\nBcc: victim@example.test"}, "body.reply_to"),
        ({"reply_to": "Name <requester@example.test>"}, "body.reply_to"),
        ({"reply_to": ""}, "body.reply_to"),
        ({"request_type": "billing"}, "body.request_type"),
        ({"message": "   "}, "body.message"),
        ({"message": "x" * 2001}, "body.message"),
    ],
)
def test_invalid_requests_are_refused_before_delivery(contact_api, fake_smtp, fields, field):
    response = contact_api().post("/api/contact", json=body(**fields))
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "VALIDATION_FAILED"
    assert [error["field"] for error in detail["errors"]] == [field]
    assert fake_smtp.sessions == []


@pytest.mark.parametrize("message", ["", "   "])
def test_account_deletion_needs_no_message(contact_api, fake_smtp, message):
    response = contact_api().post("/api/contact", json=body(request_type="account_deletion", message=message))
    assert response.status_code == 200
    [session] = fake_smtp.sessions
    [sent] = session.messages
    assert sent["Subject"] == "Pheme account deletion request"
    text = sent.get_content()
    assert "send a confirmation request" in text
    assert text.rstrip().endswith("Message:\n(none)")


def test_message_is_required_for_other_requests(contact_api, fake_smtp):
    response = contact_api().post("/api/contact", json=body(request_type="privacy", message=""))
    assert response.status_code == 422
    [error] = response.json()["detail"]["errors"]
    assert (error["field"], error["message"]) == ("body.message", "Value error, Enter a message.")
    assert fake_smtp.sessions == []


def test_reply_address_is_trimmed():
    from schemas.contact import ContactRequest

    assert ContactRequest(**body(reply_to=f"  {REQUESTER} ")).reply_to == REQUESTER


@pytest.mark.parametrize(
    "failure",
    [
        smtplib.SMTPRecipientsRefused({RECIPIENT: (550, f"5.1.1 <{RECIPIENT}> unknown".encode())}),
        smtplib.SMTPSenderRefused(553, f"not allowed to send to {RECIPIENT}".encode(), SENDER),
        smtplib.SMTPAuthenticationError(535, b"bad credentials"),
        TimeoutError(f"timed out talking about {RECIPIENT}"),
    ],
    ids=lambda exc: type(exc).__name__,
)
def test_delivery_failure_is_recoverable_and_never_names_the_recipient(
    contact_api, fake_smtp, sentry_events, failure
):
    fake_smtp.failure = failure
    response = contact_api().post("/api/contact", json=body())

    assert response.status_code == 503
    assert response.json() == {
        "detail": {
            "code": "CONTACT_DELIVERY_FAILED",
            "message": "We couldn't send your request. Try again in a few minutes.",
        }
    }
    assert sentry_events, "delivery failures are reported"
    for event in sentry_events:
        assert event["tags"]["error_code"] == "CONTACT_DELIVERY_FAILED"
        serialized = json.dumps(event, default=str)
        assert RECIPIENT not in serialized
        assert "operator-inbox" not in serialized
        assert REQUESTER not in serialized


@pytest.mark.parametrize(
    "overrides",
    [
        {"contact_recipient": ""},
        {"contact_sender": ""},
        {"contact_smtp_host": ""},
        # Unencrypted SMTP is only for a test mailbox on this machine.
        {"contact_smtp_security": "none"},
    ],
)
def test_unconfigured_delivery_fails_safely(contact_api, fake_smtp, overrides):
    response = contact_api(contact_settings(**overrides)).post("/api/contact", json=body())
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "CONTACT_DELIVERY_FAILED"
    assert fake_smtp.sessions == []


def test_plain_smtp_is_allowed_for_a_loopback_test_mailbox(contact_api, fake_smtp):
    settings = contact_settings(
        contact_smtp_host="127.0.0.1", contact_smtp_port=45325, contact_smtp_security="none",
        contact_smtp_username="",
    )
    assert contact_api(settings).post("/api/contact", json=body()).status_code == 200
    [session] = fake_smtp.sessions
    assert not session.tls and session.login_as is None


def test_mailer_error_message_names_only_the_failure_class(fake_smtp):
    fake_smtp.failure = smtplib.SMTPRecipientsRefused({RECIPIENT: (550, b"unknown")})
    with pytest.raises(ContactDeliveryError) as raised:
        SmtpContactMailer(contact_settings()).send(
            ContactSubmission(reply_to=REQUESTER, request_type="support", message="Hi")
        )
    assert str(raised.value) == "SMTP delivery failed: SMTPRecipientsRefused"
    assert raised.value.__cause__ is None and raised.value.__suppress_context__


def test_repeated_requests_from_one_client_are_rate_limited(contact_api, fake_smtp):
    client = contact_api()
    statuses = [client.post("/api/contact", json=body()).status_code for _ in range(6)]
    assert statuses == [200] * 5 + [429]
    refused = client.post("/api/contact", json=body())
    assert refused.json() == {"detail": {"code": "RATE_LIMITED", "message": "Too many requests. Try again later."}}
    # Another client is still served.
    other = client.post("/api/contact", json=body(), headers={"x-real-ip": "203.0.113.9"})
    assert other.status_code == 200
    assert len(fake_smtp.sessions) == 6


def test_limiter_window_and_overall_cap():
    now = [0.0]
    limiter = SlidingWindowLimiter(2, 60, clock=lambda: now[0])
    assert [limiter.allow("a"), limiter.allow("a"), limiter.allow("a")] == [True, True, False]
    now[0] = 60.0
    assert limiter.allow("a")

    overall = ContactLimiter(client_limit=5, overall_limit=30, clock=lambda: 0.0)
    accepted = sum(overall.allow(f"client-{i}") for i in range(40))
    assert accepted == 30


def test_default_limits():
    settings = Settings(_env_file=None)
    assert (settings.contact_client_limit_per_hour, settings.contact_overall_limit_per_hour) == (5, 30)


def test_settings_example_uses_placeholders_only():
    from pathlib import Path

    example = (Path(__file__).resolve().parents[1] / ".env.example").read_text(encoding="utf-8")
    assert "contact_recipient=" in example
    for line in example.splitlines():
        if line.startswith("contact_") and "@" in line:
            assert "@example.com" in line or "@example.test" in line, line
