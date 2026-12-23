import { describe, expect, it } from "vitest";
import { GIB, MIB, parseByteSize, parseDurationSeconds } from "./units.js";
import { expectedPartSize, planParts } from "./uploads.js";

describe("parseByteSize and parseDurationSeconds", () => {
  it("parses units", () => {
    expect(parseByteSize("500GiB")).toBe(500 * GIB);
    expect(parseByteSize("20 GB")).toBe(20_000_000_000);
    expect(parseByteSize("1.5MiB")).toBe(1_572_864);
    expect(parseByteSize("1048576")).toBe(MIB);
    expect(parseDurationSeconds("24h")).toBe(86_400);
    expect(parseDurationSeconds("14d")).toBe(1_209_600);
    expect(parseDurationSeconds("90")).toBe(90);
  });

  it("rejects values without a meaning", () => {
    for (const raw of ["", "abc", "-1GiB", "0", "10 parsecs"]) {
      expect(() => parseByteSize(raw)).toThrow(/Invalid size/);
      expect(() => parseDurationSeconds(raw)).toThrow(/Invalid duration/);
    }
  });
});

describe("planParts", () => {
  it.each([
    [100 * MIB, 16 * MIB],
    [20 * GIB, 16 * MIB],
    [200 * GIB, 21 * MIB],
    [500 * GIB, 52 * MIB],
  ])("plans a file of %d bytes with parts of %d bytes", (size, partSize) => {
    const plan = planParts(size);
    expect(plan.partSizeBytes).toBe(partSize);
    expect(plan.partCount).toBeLessThanOrEqual(10_000);
    const total = Array.from({ length: plan.partCount }, (_, i) =>
      expectedPartSize(i + 1, plan, size),
    ).reduce((sum, bytes) => sum + bytes, 0);
    expect(total).toBe(size);
  });

  it("plans one part for a tiny file", () => {
    expect(planParts(1)).toEqual({ partSizeBytes: 16 * MIB, partCount: 1 });
    expect(() => planParts(0)).toThrow(RangeError);
  });
});
