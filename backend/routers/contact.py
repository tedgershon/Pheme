"""Public contact form (#167): support, privacy and account-deletion requests.

No sign-in is needed, so people who have lost access to their account can
still write. The server resolves the recipient from private configuration;
responses never include it.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Request

from observability import AppError, ErrorCode, current_request_id
from schemas.contact import ContactRequest, ContactResponse
from schemas.errors import error_responses
from services.contact_delivery import (
    ContactDeliveryError,
    ContactLimiter,
    ContactSubmission,
    SmtpContactMailer,
    get_contact_limiter,
    get_contact_mailer,
)

router = APIRouter(prefix="/api", tags=["contact"])


def _client_key(request: Request) -> str:
    """The caller's address. Vercel sets these headers and overwrites spoofed ones."""
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return real_ip.strip()
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


# A plain function: SMTP is blocking, so FastAPI runs it in its thread pool.
@router.post("/contact", response_model=ContactResponse, responses=error_responses(422, 429, 503))
def submit_contact_request(
    body: ContactRequest,
    request: Request,
    mailer: Annotated[SmtpContactMailer, Depends(get_contact_mailer)],
    limiter: Annotated[ContactLimiter, Depends(get_contact_limiter)],
) -> ContactResponse:
    if body.website:
        # Automated submission: answer as if accepted and send nothing.
        return ContactResponse()
    if not limiter.allow(_client_key(request)):
        raise AppError(429, ErrorCode.RATE_LIMITED, "Too many requests. Try again later.")
    submission = ContactSubmission(
        reply_to=body.reply_to,
        request_type=body.request_type,
        message=body.message,
        request_id=current_request_id(),
    )
    try:
        mailer.send(submission)
    except ContactDeliveryError as exc:
        raise AppError(
            503,
            ErrorCode.CONTACT_DELIVERY_FAILED,
            "We couldn't send your request. Try again in a few minutes.",
            original=exc,
        ) from None
    return ContactResponse()
