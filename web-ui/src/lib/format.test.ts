import { describe, expect, it } from "vitest";
import { formatDateTime, formatPercent, shortCommit } from "./format";

describe("formatPercent", () => {
  it("formats missing values with a dash", () => {
    expect(formatPercent(null)).toBe("—");
  });

  it("formats integers without decimals", () => {
    expect(formatPercent(100)).toBe("100 %");
    expect(formatPercent(0)).toBe("0 %");
  });

  it("formats decimals with a French decimal separator and one digit", () => {
    expect(formatPercent(85.5)).toBe("85,5 %");
    expect(formatPercent(85.56)).toBe("85,6 %");
  });
});

describe("shortCommit", () => {
  it("keeps the first seven characters of a commit SHA", () => {
    expect(shortCommit("a1b2c3d4e5f6")).toBe("a1b2c3d");
  });

  it("falls back to a dash for an empty SHA", () => {
    expect(shortCommit("")).toBe("—");
  });
});

describe("formatDateTime", () => {
  it("returns invalid values unchanged", () => {
    expect(formatDateTime("not-a-date")).toBe("not-a-date");
  });

  it("formats valid ISO timestamps", () => {
    expect(formatDateTime("2026-12-29T18:23:00Z")).toContain("2026");
  });
});
