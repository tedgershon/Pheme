import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  type ApiErrorBody,
  INVALID_RESPONSE,
  listMarkets,
  parseApiError,
  reviewMarket,
} from "../api";
import type {
  ReviewApprovalResponse,
  ReviewedMarket,
  ReviewMarketRequest,
  ReviewMarketResponse,
} from "../types";

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }));

vi.mock("@sentry/nextjs", () => ({ captureException }));
vi.mock("../supabase", () => ({ supabase: null }));

describe("ApiError", () => {
  it("exposes the envelope code and message", () => {
    const detail: ApiErrorBody = {
      code: "BET_INSUFFICIENT_BALANCE",
      message: "Not enough.",
    };
    const raw = JSON.stringify({ detail });
    const error = new ApiError(409, raw);

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ApiError");
    expect(error.status).toBe(409);
    expect(error.code).toBe(detail.code);
    expect(error.userMessage).toBe(detail.message);
    expect(error.message).toBe(detail.message);
    expect(error.fieldErrors).toEqual([]);
    expect(error.raw).toBe(raw);
  });

  it("extracts validation fields", () => {
    const detail: ApiErrorBody = {
      code: "VALIDATION_FAILED",
      message: "Validation failed.",
      errors: [
        { field: "body.title", message: "required", type: "missing" },
        { field: "body.amount", message: "too small", type: "value_error" },
      ],
    };
    const error = new ApiError(422, JSON.stringify({ detail }));

    expect(error.code).toBe("VALIDATION_FAILED");
    expect(error.message).toBe("Validation failed.");
    expect(error.fieldErrors).toEqual([
      { field: "body.title", message: "required" },
      { field: "body.amount", message: "too small" },
    ]);
  });

  it.each([
    "",
    "Internal server error.",
    "<html>Proxy error</html>",
    '{"detail":',
    "null",
    "[]",
    "{}",
    '{"detail":"Not Found"}',
    '{"detail":{"code":5,"message":"private database error"}}',
    '{"detail":{"message":"private database error"}}',
    '{"detail":{"code":"VALIDATION_FAILED","message":"Validation failed.","errors":{}}}',
    '{"detail":{"code":"VALIDATION_FAILED","message":"Validation failed.","errors":[{"field":1}]}}',
  ])("rejects a body outside the error contract %j", (raw) => {
    const error = new ApiError(500, raw);

    expect(error.code).toBe(INVALID_RESPONSE);
    expect(error.message).toBe("The server sent an unexpected response.");
    expect(error.fieldErrors).toEqual([]);
    expect(error.raw).toBe(raw);
  });
});

describe("parseApiError", () => {
  it("returns the structured fields from an ApiError", () => {
    const error = new ApiError(
      422,
      JSON.stringify({
        detail: {
          code: "VALIDATION_FAILED",
          message: "Validation failed.",
          errors: [{ field: "title", message: "required", type: "missing" }],
        },
      }),
    );

    expect(parseApiError(error, "Fallback.")).toEqual({
      code: "VALIDATION_FAILED",
      message: "Validation failed.",
      fieldErrors: [{ field: "title", message: "required" }],
    });
  });

  it("keeps private text out of a response outside the contract", () => {
    expect(parseApiError(new ApiError(500, "private database error"))).toEqual({
      code: INVALID_RESPONSE,
      message: "The server sent an unexpected response.",
      fieldErrors: [],
    });
  });

  it.each([
    Object.assign(new Error("private cancellation details"), {
      name: "AbortError",
    }),
    new DOMException("The operation was aborted.", "AbortError"),
  ])("normalizes an AbortError", (error) => {
    expect(parseApiError(error)).toEqual({
      code: "ABORTED",
      message: "Request cancelled.",
      fieldErrors: [],
    });
  });

  it.each(["Failed to fetch", "fetch failed", "FETCH failed"])(
    "normalizes a network TypeError: %s",
    (message) => {
      expect(parseApiError(new TypeError(message))).toEqual({
        code: "NETWORK_ERROR",
        message: "Connection failed. Check your internet.",
        fieldErrors: [],
      });
    },
  );

  it.each([
    new Error("private database error"),
    new Error("fetch failed"),
    new TypeError("Cannot read properties of undefined"),
    "private database error",
    { message: "private database error" },
    null,
    undefined,
  ])("uses the supplied fallback for an unknown error", (error) => {
    expect(parseApiError(error, "Failed to create market.")).toEqual({
      code: "UNKNOWN",
      message: "Failed to create market.",
      fieldErrors: [],
    });
  });

  it("provides a default fallback", () => {
    expect(parseApiError(undefined)).toEqual({
      code: "UNKNOWN",
      message: "Something went wrong.",
      fieldErrors: [],
    });
  });
});

describe("ApiError through the fetch helper", () => {
  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:8000"));

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    captureException.mockClear();
  });

  it("does not send unauthenticated browser requests without Auth configuration", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("window", {});
    vi.stubGlobal("fetch", fetchMock);
    await expect(listMarkets()).rejects.toMatchObject({
      code: "AUTH_UNAVAILABLE",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("surfaces an envelope message through an existing API call", async () => {
    const raw = JSON.stringify({
      detail: { code: "INTERNAL_ERROR", message: "Please try again." },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(raw, { status: 500 })),
    );

    await expect(listMarkets()).rejects.toMatchObject({
      name: "ApiError",
      status: 500,
      code: "INTERNAL_ERROR",
      message: "Please try again.",
      raw,
    });
  });

  it("keeps successful API responses unchanged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("[]", { status: 200 })),
    );

    await expect(listMarkets()).resolves.toEqual([]);
  });

  it("reports a server failure with the backend request ID", async () => {
    const raw = JSON.stringify({
      detail: { code: "INTERNAL_ERROR", message: "Internal server error." },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(raw, {
          status: 500,
          headers: { "x-request-id": "rid-123" },
        }),
      ),
    );

    const error = await listMarkets({ status: "open" }).catch((e) => e);

    expect(error).toMatchObject({ status: 500, requestId: "rid-123" });
    expect(captureException).toHaveBeenCalledTimes(1);
    expect(captureException).toHaveBeenCalledWith(error, {
      tags: {
        error_code: "INTERNAL_ERROR",
        http_status: "500",
        request_id: "rid-123",
      },
      extra: { path: "/api/markets" },
    });
  });

  it("reports a client response outside the error contract", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("Not Found", { status: 404 })),
    );

    const error = await listMarkets().catch((e) => e);

    expect(error).toMatchObject({ status: 404, code: INVALID_RESPONSE });
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it("does not report expected client errors", async () => {
    const raw = JSON.stringify({
      detail: { code: "MARKET_NOT_FOUND", message: "Market not found." },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(raw, {
          status: 404,
          headers: { "x-request-id": "rid-404" },
        }),
      ),
    );

    await expect(listMarkets()).rejects.toMatchObject({
      status: 404,
      requestId: "rid-404",
    });
    expect(captureException).not.toHaveBeenCalled();
  });
});

describe("reviewMarket", () => {
  const approval: ReviewApprovalResponse = {
    market_id: "m1",
    status: "open",
    reviewed_by: "admin-1",
  };
  const denied: ReviewedMarket = {
    id: "m1",
    slug: "will-it-rain",
    title: "Will it rain?",
    description: "Pittsburgh",
    creator_id: "creator-1",
    created_at: "2026-12-01T00:00:00Z",
    close_at: "2027-01-01T00:00:00Z",
    status: "denied",
    resolution_criteria: "Official gauge",
    yes_pool_total: 0,
    no_pool_total: 0,
    category: "All",
    categories: ["All"],
    resolved_outcome: null,
    resolved_at: null,
    resolved_automatically: false,
    resolution_reminder_sent_at: null,
    official_source: null,
    yes_criteria: null,
    no_criteria: null,
    ambiguity_criteria: null,
    proposed_outcome: null,
    proposed_at: null,
    admin_proposer_id: null,
    admin_proposer_name: null,
    proposal_evidence: null,
    dispute_deadline: null,
    reviewed_by: "admin-1",
    review_date: "2026-12-02T00:00:00Z",
    review_notes: "Needs sharper criteria.",
    link: null,
    market_type: "binary",
    multichoice_type: null,
    resolution_window_end: null,
    backrolled_at: null,
    backrolled_by: null,
    backroll_cutoff_at: null,
    backroll_bets_cancelled: null,
    backroll_total_refunded: null,
  };

  function answerWith(body: unknown) {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  beforeEach(() => vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:8000"));

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("returns the approval summary and sends the edits unchanged", async () => {
    const fetchMock = answerWith(approval);

    // The declared type is checked by `tsc`: a denial's array does not fit it.
    const result: ReviewApprovalResponse = await reviewMarket("m1", {
      action: "approve",
      notes: "Looks good",
      title: "Sharper title",
    });

    expect(result).toEqual(approval);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:8000/api/admin/markets/m1/review");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      action: "approve",
      notes: "Looks good",
      title: "Sharper title",
    });
  });

  it("returns the denied market in an array", async () => {
    answerWith([denied]);

    const result: ReviewedMarket[] = await reviewMarket("m1", {
      action: "deny",
      notes: "Needs sharper criteria.",
    });

    expect(result).toEqual([denied]);
    expect(result[0].review_notes).toBe("Needs sharper criteria.");
  });

  it("types a runtime action as either response", async () => {
    answerWith([denied]);
    const request: ReviewMarketRequest = {
      action: "deny",
      notes: "Needs sharper criteria.",
    };

    const result: ReviewMarketResponse = await reviewMarket("m1", request);

    expect(Array.isArray(result)).toBe(true);
  });
});
