from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from config import cors_options, get_settings
from dependencies import require_admin
from middleware.request_context import RequestContextMiddleware
from observability import (
    AppError,
    ErrorCode,
    init_observability,
    report_and_safe_message,
)
from routers import (
    admin,
    auth,
    bets,
    contact,
    leaderboard,
    markets,
    notifications,
    portfolio,
    resolution,
    rewards,
)
from schemas.errors import error_responses

init_observability()

is_production = get_settings().sentry_environment == "production"
app = FastAPI(
    title="Pheme API",
    version="0.1.0",
    docs_url=None if is_production else "/docs",
    redoc_url=None if is_production else "/redoc",
    openapi_url=None if is_production else "/openapi.json",
    responses=error_responses(422),
)


@app.exception_handler(RequestValidationError)
async def validation_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={
            "detail": {
                "code": ErrorCode.VALIDATION_FAILED.value,
                "message": "Validation failed.",
                "errors": [
                    {
                        "field": ".".join(str(part) for part in error["loc"]),
                        "message": error["msg"],
                        "type": error["type"],
                    }
                    for error in exc.errors()
                ],
            }
        },
    )


# Framework errors raised before a route runs (unknown path, wrong method).
_FRAMEWORK_ERRORS = {
    404: AppError(404, ErrorCode.NOT_FOUND, "Not found."),
    405: AppError(405, ErrorCode.METHOD_NOT_ALLOWED, "Method not allowed."),
}


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    """Render every HTTP error as the structured envelope.

    Application code raises ``AppError``, whose detail is already the envelope.
    Any other HTTPException is either a framework routing error or a bug that
    is reported and answered with the generic internal error.
    """
    error = exc if isinstance(exc, AppError) else _FRAMEWORK_ERRORS.get(exc.status_code)
    if error is not None:
        return JSONResponse(status_code=error.status_code, content={"detail": error.detail}, headers=exc.headers)
    message = report_and_safe_message(exc, "Internal server error.", code=ErrorCode.INTERNAL_ERROR)
    return JSONResponse(
        status_code=500,
        content={"detail": {"code": ErrorCode.INTERNAL_ERROR.value, "message": message}},
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    # RequestContextMiddleware reports route failures with request context.
    # This fallback covers failures outside it, such as in CORSMiddleware.
    if isinstance(exc, HTTPException):
        raise exc
    message = report_and_safe_message(exc, "Internal server error.", code=ErrorCode.INTERNAL_ERROR)
    return JSONResponse(
        status_code=500,
        content={"detail": {"code": ErrorCode.INTERNAL_ERROR.value, "message": message}},
    )


app.add_middleware(RequestContextMiddleware)
app.add_middleware(CORSMiddleware, **cors_options(get_settings()))

app.include_router(admin.router)
app.include_router(auth.router)
app.include_router(resolution.router)
app.include_router(markets.router)
app.include_router(bets.router)
app.include_router(notifications.router)
app.include_router(portfolio.router)
app.include_router(leaderboard.router)
app.include_router(rewards.router)
app.include_router(contact.router)


@app.get("/")
def health_check():
    return {"status": "ok", "service": "pheme-api"}


# Temporary smoke-test endpoint for verifying Sentry capture end-to-end.
# Gated to development to avoid exposing an arbitrary 500-trigger in prod.
if get_settings().sentry_environment == "development":

    @app.post("/api/__sentry-test", responses=error_responses(400, 401, 403, 500))
    def _sentry_test(_current_user: Annotated[dict, Depends(require_admin)]) -> dict:
        raise RuntimeError("sentry-test: intentional failure for verification")
