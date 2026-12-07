import { describe, expect, it } from "vitest";
import { parseLimit } from "./run-limits";

describe("parseLimit", () => {
  it("treats an empty field as the default", () => {
    expect(parseLimit("  ", true)).toBeNull();
  });

  it("takes positive numbers, whole ones for tokens", () => {
    expect(parseLimit("5000", true)).toBe(5000);
    expect(parseLimit("2.5", false)).toBe(2.5);
    expect(parseLimit("2.5", true)).toBe("invalid");
    expect(parseLimit("0", false)).toBe("invalid");
    expect(parseLimit("-3", true)).toBe("invalid");
    expect(parseLimit("abc", false)).toBe("invalid");
  });
});
