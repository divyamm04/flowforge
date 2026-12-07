import { describe, expect, it } from "vitest";
import { formatRupees } from "./money";

describe("formatRupees", () => {
  it("shows paise for small amounts and two decimals otherwise", () => {
    expect(formatRupees(0.0123)).toBe("₹0.0123");
    expect(formatRupees(1250.5)).toBe("₹1,250.50");
    expect(formatRupees(0)).toBe("₹0.00");
  });
});
