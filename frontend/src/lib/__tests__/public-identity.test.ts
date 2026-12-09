import { describe, expect, it } from "vitest";
import { primaryName, secondaryName } from "../public-name";
import {
  DISPLAY_NAME_CHARACTERS,
  DISPLAY_NAME_NOT_ALLOWED,
  DISPLAY_NAME_TOO_LONG,
  filterDisplayNameInput,
  filterUsernameInput,
  isDisplayNameRuleMessage,
  isUsernameRuleMessage,
  normalizeDisplayName,
  normalizeUsername,
  USERNAME_NOT_ALLOWED,
  USERNAME_RULE,
  USERNAME_TOO_SHORT,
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
  it.each(["abc", "user123", "a".repeat(20), " tartan42 ", "TarTan42"])(
    "accepts %j",
    (value) => {
      expect(usernameError(value)).toBeNull();
    },
  );

  it.each(["", "a", "ab", " ab ", "AB"])("refuses %j as too short", (value) => {
    expect(usernameError(value)).toBe(USERNAME_TOO_SHORT);
    expect(USERNAME_TOO_SHORT).toBe(
      "Your username must be at least 3 characters",
    );
  });

  it.each([
    "tar tan",
    "tar.tan",
    "tar_tan",
    "tar-tan",
    "tartañ",
    "a".repeat(21),
  ])("refuses %j", (value) => {
    expect(usernameError(value)).toBe(USERNAME_RULE);
  });

  it("puts every API username message on the field", () => {
    expect(isUsernameRuleMessage(USERNAME_TOO_SHORT)).toBe(true);
    expect(isUsernameRuleMessage(USERNAME_RULE)).toBe(true);
    expect(isUsernameRuleMessage(USERNAME_NOT_ALLOWED)).toBe(true);
    expect(USERNAME_NOT_ALLOWED).toBe(
      "Choose a different username. Usernames can't contain profanity or slurs.",
    );
    expect(isUsernameRuleMessage("Failed to update profile.")).toBe(false);
  });

  it("puts every API display name message on its field, not the username's", () => {
    expect(DISPLAY_NAME_NOT_ALLOWED).toBe(
      "Choose a different display name. Display names can't contain profanity or slurs.",
    );
    expect(DISPLAY_NAME_TOO_LONG).toBe(
      "Display name is too long. Please keep it to 32 characters or fewer.",
    );
    for (const message of [
      DISPLAY_NAME_NOT_ALLOWED,
      DISPLAY_NAME_TOO_LONG,
      DISPLAY_NAME_CHARACTERS,
    ]) {
      expect(isDisplayNameRuleMessage(message)).toBe(true);
      expect(isUsernameRuleMessage(message)).toBe(false);
    }
    expect(isDisplayNameRuleMessage(USERNAME_NOT_ALLOWED)).toBe(false);
    expect(isDisplayNameRuleMessage("Failed to update profile.")).toBe(false);
  });

  it.each([
    ["Tar Tan_42!", "tartan42"],
    ["casey.g", "caseyg"],
    ["tartañ@cmu", "tartacmu"],
    ["émoji😀ok", "mojiok"],
    ["a1".repeat(15), "a1".repeat(10)],
  ])("keeps only lowercase letters and digits of %j", (typed, kept) => {
    expect(filterUsernameInput(typed)).toBe(kept);
  });

  it.each([
    ["Scotty Dog", "Scotty Dog"],
    ["Mary-Kate O'Brien", "Mary-Kate OBrien"],
    ["dr._who <script>", "dr._who script"],
    ["Zoë 😀!", "Zo "],
    ["a!".repeat(40), "a".repeat(32)],
  ])("keeps only display name characters of %j", (typed, kept) => {
    expect(filterDisplayNameInput(typed)).toBe(kept);
  });

  it("stores usernames in lowercase", () => {
    expect(normalizeUsername(" TarTan42 ")).toBe("tartan42");
  });

  it("stores a blank display name as unset", () => {
    expect(normalizeDisplayName("   ")).toBeNull();
    expect(normalizeDisplayName("  Scotty   Dog ")).toBe("Scotty Dog");
  });
});
