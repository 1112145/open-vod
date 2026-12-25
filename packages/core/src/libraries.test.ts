import { describe, expect, it } from "vitest";
import { slugify } from "./libraries.js";

describe("slugify", () => {
  it.each([
    ["Internal training", "internal-training"],
    ["Đào tạo nội bộ", "dao-tao-noi-bo"],
    ["  Café & Crème — 2027!  ", "cafe-creme-2027"],
    ["Team_7", "team-7"],
    ["培训", ""],
  ])("turns %j into %j", (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it("cuts long names without leaving a hyphen at the end", () => {
    const slug = slugify(`${"a".repeat(59)} long name`);
    expect(slug).toBe("a".repeat(59));
  });
});
