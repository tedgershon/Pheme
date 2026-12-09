import re
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field, StringConstraints

CONTACT_MESSAGE_MAX = 2000

# A plain addr-spec: no display name, comments, whitespace or line breaks, so
# it is safe to use as the notification's Reply-To header.
_ADDRESS = re.compile(
    r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+"
    r"@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
    r"(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+"
)


def validate_reply_address(value: str) -> str:
    value = value.strip()
    local = value.split("@", 1)[0]
    if len(value) > 254 or len(local) > 64 or not _ADDRESS.fullmatch(value):
        raise ValueError("Enter a valid email address.")
    return value


ContactRequestType = Literal["support", "privacy", "account_deletion"]


class ContactRequest(BaseModel):
    reply_to: Annotated[str, Field(max_length=320), AfterValidator(validate_reply_address)]
    request_type: ContactRequestType
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=CONTACT_MESSAGE_MAX)]
    # Hidden from people; a value means an automated submission (honeypot).
    website: Annotated[str, Field(max_length=500)] = ""


class ContactResponse(BaseModel):
    status: Literal["received"] = "received"
