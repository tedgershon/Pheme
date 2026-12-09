"""Deliver contact-form requests to the private operator inbox (#167).

The recipient comes from private server configuration and stays on the server:
it never appears in a response, an error message, a log line or a Sentry event.
Delivery failures are reduced to the exception's class name before they leave
this module, because SMTP errors can quote the recipient address.
"""

from __future__ import annotations

import logging
import smtplib
import ssl
import threading
import time
from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formatdate, make_msgid

from config import Settings, get_settings

logger = logging.getLogger(__name__)

REQUEST_TYPE_LABELS = {
    "support": "Support",
    "privacy": "Privacy",
    "account_deletion": "Account deletion",
}

SMTP_TIMEOUT_SECONDS = 10
_LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

# The rate limits (Settings.contact_*_limit_per_hour) count accepted
# submissions per serverless instance. They bound abuse of a public form that
# sends email; they are not a guarantee across instances.
LIMIT_WINDOW_SECONDS = 60 * 60


class ContactDeliveryError(Exception):
    """Delivery failed. The message names only the kind of failure."""


@dataclass(frozen=True)
class ContactSubmission:
    reply_to: str
    request_type: str
    message: str
    request_id: str | None = None


def subject_for(request_type: str) -> str:
    return f"Pheme {REQUEST_TYPE_LABELS[request_type].lower()} request"


def build_notification(submission: ContactSubmission, *, sender: str, recipient: str) -> EmailMessage:
    """The internal notification. Replies go to the requester through Reply-To."""
    label = REQUEST_TYPE_LABELS[submission.request_type]
    lines = [
        "New request from the Pheme contact form.",
        "",
        f"Request type: {label}",
        f"Reply address: {submission.reply_to} (typed by the requester; not verified)",
    ]
    if submission.request_id:
        lines.append(f"Request ID: {submission.request_id}")
    if submission.request_type == "account_deletion":
        lines += [
            "",
            "Account deletion: confirm that the requester owns the account before",
            "changing anything, for example by asking them to write from the",
            "account's @andrew.cmu.edu address.",
        ]
    lines += [
        "",
        "Reply only from a sender that keeps this inbox's address private.",
        "",
        "Message:",
        submission.message,
    ]

    email = EmailMessage()
    email["Subject"] = subject_for(submission.request_type)
    email["From"] = sender
    email["To"] = recipient
    email["Reply-To"] = submission.reply_to
    email["Date"] = formatdate(localtime=False)
    email["Message-ID"] = make_msgid(domain="pheme.contact")
    email.set_content("\n".join(lines))
    return email


class SmtpContactMailer:
    """Send notifications through the SMTP server in private configuration."""

    def __init__(self, settings: Settings):
        self._settings = settings

    @property
    def configured(self) -> bool:
        s = self._settings
        if not (s.contact_recipient and s.contact_sender and s.contact_smtp_host):
            return False
        # Never send credentials or requests unencrypted beyond this machine.
        return s.contact_smtp_security != "none" or s.contact_smtp_host in _LOOPBACK_HOSTS

    def send(self, submission: ContactSubmission) -> None:
        if not self.configured:
            raise ContactDeliveryError("Contact delivery is not configured.")
        s = self._settings
        message = build_notification(submission, sender=s.contact_sender, recipient=s.contact_recipient)
        try:
            refused = self._deliver(message)
        except (smtplib.SMTPException, OSError, ValueError) as exc:
            # The original can quote the recipient; keep only its class name.
            raise ContactDeliveryError(f"SMTP delivery failed: {type(exc).__name__}") from None
        if refused:
            raise ContactDeliveryError("SMTP delivery failed: recipient refused")
        logger.info("Contact request delivered", extra={"request_type": submission.request_type})

    def _deliver(self, message: EmailMessage) -> dict:
        s = self._settings
        context = ssl.create_default_context()
        if s.contact_smtp_security == "ssl":
            server: smtplib.SMTP = smtplib.SMTP_SSL(
                s.contact_smtp_host, s.contact_smtp_port, timeout=SMTP_TIMEOUT_SECONDS, context=context
            )
        else:
            server = smtplib.SMTP(s.contact_smtp_host, s.contact_smtp_port, timeout=SMTP_TIMEOUT_SECONDS)
        with server:
            if s.contact_smtp_security == "starttls":
                server.starttls(context=context)
            if s.contact_smtp_username:
                server.login(s.contact_smtp_username, s.contact_smtp_password)
            return server.send_message(message)


def get_contact_mailer() -> SmtpContactMailer:
    return SmtpContactMailer(get_settings())


class SlidingWindowLimiter:
    """Allow at most ``limit`` events per ``window`` seconds for each key."""

    def __init__(self, limit: int, window: float, clock: Callable[[], float] = time.monotonic):
        self.limit, self.window, self._clock = limit, window, clock
        self._events: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = self._clock()
        with self._lock:
            events = self._events.setdefault(key, deque())
            while events and now - events[0] >= self.window:
                events.popleft()
            if len(events) >= self.limit:
                return False
            events.append(now)
            # Forget idle clients so the table cannot grow without bound.
            if len(self._events) > 10_000:
                self._events = {k: v for k, v in self._events.items() if v and now - v[-1] < self.window}
            return True


class ContactLimiter:
    """Per-client limit first, then the overall limit."""

    def __init__(self, client_limit: int, overall_limit: int, clock: Callable[[], float] = time.monotonic):
        self.per_client = SlidingWindowLimiter(client_limit, LIMIT_WINDOW_SECONDS, clock=clock)
        self.overall = SlidingWindowLimiter(overall_limit, LIMIT_WINDOW_SECONDS, clock=clock)

    @classmethod
    def from_settings(cls, settings: Settings) -> ContactLimiter:
        return cls(settings.contact_client_limit_per_hour, settings.contact_overall_limit_per_hour)

    def allow(self, client: str) -> bool:
        return self.per_client.allow(client) and self.overall.allow("all")


_contact_limiter: ContactLimiter | None = None


def get_contact_limiter() -> ContactLimiter:
    global _contact_limiter
    if _contact_limiter is None:
        _contact_limiter = ContactLimiter.from_settings(get_settings())
    return _contact_limiter
