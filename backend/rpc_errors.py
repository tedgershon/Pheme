"""Read the machine-readable reason a stored function attached to a refusal.

A domain function raises an expected refusal with ``RAISE EXCEPTION '<prose>'
USING DETAIL = 'pheme.reason=<domain>.<reason>'``. PostgREST returns the detail
as ``APIError.details``. Routers map the reason, never the message: the prose is
for logs and may be reworded without changing a response.

See ``docs/OBSERVABILITY.md`` ("Database error reasons") for the contract.
"""

from __future__ import annotations

import re

from postgrest.exceptions import APIError

# PostgreSQL's SQLSTATE for RAISE EXCEPTION without an ERRCODE.
RAISE_EXCEPTION_SQLSTATE = "P0001"
REASON_PREFIX = "pheme.reason="
# ``domain.reason`` in lowercase snake case, so a free-text detail never matches.
_REASON = re.compile(r"[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*")


def rpc_reason(error: APIError) -> str | None:
    """The reason of an expected stored-function refusal, or None for anything else.

    Only a RAISE EXCEPTION carrying the exact detail grammar counts. A
    constraint violation, a missing function, a connection failure or an
    exception whose prose merely resembles a refusal has no reason and must be
    treated as an internal failure.
    """
    details = error.details
    if error.code != RAISE_EXCEPTION_SQLSTATE or not isinstance(details, str):
        return None
    if not details.startswith(REASON_PREFIX):
        return None
    reason = details[len(REASON_PREFIX):]
    return reason if _REASON.fullmatch(reason) else None
