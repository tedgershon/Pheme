import { describe, expect, it } from "vitest";
import { primaryName, secondaryName } from "../public-name";
import {
  normalizeDisplayName,
  USERNAME_RULE,
  usernameError,
} from "../username";

describe("public identity", () => {
  it("shows the display name over the username", () => {
    const person = { username: "tartan42", display_name: "Scotty" };
    expect(primaryName(person)).toBe("Scotty");
    expect(secondaryName(person)).toBe("tartan42");
  });

  it("shows the username once when no display name is set", () => {
    for (const display_name of [null, "", "   "]) {
      const person = { username: "tartan42", display_name };
      expect(primaryName(person)).toBe("tartan42");
      expect(secondaryName(person)).toBeNull();
    }
  });

  it("tells users with the same display name apart by username", () => {
    const a = { username: "alpha1", display_name: "Same Name" };
    const b = { username: "bravo2", display_name: "Same Name" };
    expect(primaryName(a)).toBe(primaryName(b));
    expect(secondaryName(a)).not.toBe(secondaryName(b));
  });
});

describe("username rule", () => {
  it.each(["abc", "user123", "a".repeat(32), " tartan42 "])(
    "accepts %j",
    (value) => {
      expect(usernameError(value)).toBeNull();
    },
  );

  it.each([
    "ab",
    "Tartan",
    "tar tan",
    "tar.tan",
    "tar_tan",
    "tar-tan",
    "tartañ",
    "",
    "a".repeat(33),
  ])("refuses %j", (value) => {
    expect(usernameError(value)).toBe(USERNAME_RULE);
  });

  it("stores a blank display name as unset", () => {
    expect(normalizeDisplayName("   ")).toBeNull();
    expect(normalizeDisplayName("  Scotty   Dog ")).toBe("Scotty Dog");
  });
});
