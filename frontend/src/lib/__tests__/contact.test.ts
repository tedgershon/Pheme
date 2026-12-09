import { describe, expect, it } from "vitest";
import {
  CONTACT_REQUEST_TYPES,
  isValidReplyAddress,
  mapContactFieldErrors,
  validateContact,
} from "../contact";

const valid = {
  reply_to: "requester@example.test",
  request_type: "support" as const,
  message: "Hello",
  website: "",
};

describe("contact form", () => {
  it("offers the three request types the API accepts", () => {
    expect(CONTACT_REQUEST_TYPES.map((type) => type.value)).toEqual([
      "support",
      "privacy",
      "account_deletion",
    ]);
  });

  it.each([
    ["requester@example.test", true],
    ["  first.last+tag@andrew.cmu.edu ", true],
    ["no-at-sign", false],
    ["two@@example.test", false],
    ["Name <requester@example.test>", false],
    ["requester@example.test\r\nBcc: x@example.test", false],
    ["requester@localhost", false],
    [`${"a".repeat(65)}@example.test`, false],
  ])("checks the reply address %j", (address, expected) => {
    expect(isValidReplyAddress(address)).toBe(expected);
  });

  it("asks for an address and a message", () => {
    expect(validateContact(valid)).toEqual({});
    expect(validateContact({ ...valid, reply_to: " ", message: "\n" })).toEqual(
      {
        reply_to: "Enter your email address.",
        message: "Enter a message.",
      },
    );
    expect(validateContact({ ...valid, reply_to: "nope" })).toEqual({
      reply_to: "Enter a valid email address.",
    });
  });

  it("lets an account deletion request leave the message empty", () => {
    expect(
      validateContact({
        ...valid,
        request_type: "account_deletion",
        message: "",
      }),
    ).toEqual({});
    expect(
      validateContact({ ...valid, request_type: "privacy", message: "" }),
    ).toEqual({ message: "Enter a message." });
  });

  it("places server field errors on their inputs", () => {
    expect(
      mapContactFieldErrors([
        {
          field: "body.reply_to",
          message: "Value error, Enter a valid email address.",
        },
        {
          field: "body.message",
          message: "String should have at least 1 character",
        },
        { field: "body.website", message: "Too long" },
      ]),
    ).toEqual({
      byField: {
        reply_to: "Enter a valid email address.",
        message: "String should have at least 1 character",
      },
      unmapped: ["Too long"],
    });
  });
});
