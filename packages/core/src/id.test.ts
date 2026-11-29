import { describe, expect, it } from "vitest";
import { isUuidV7, parseUuidV7Timestamp, uuidv7, UuidV7Schema } from "./id.js";

describe("uuidv7", () => {
  it("generates valid RFC 9562 UUIDv7 strings", () => {
    const id = uuidv7();
    expect(isUuidV7(id)).toBe(true);
    expect(UuidV7Schema.safeParse(id).success).toBe(true);
    expect(id[14]).toBe("7");
    expect(["8", "9", "a", "b"]).toContain(id[19]);
  });

  it("encodes the timestamp and stays strictly monotonic within a tight loop", () => {
    const before = Date.now();
    const ids = Array.from({ length: 2500 }, () => uuidv7());
    const after = Date.now();

    for (let i = 1; i < ids.length; i += 1) {
      expect(ids[i]! > ids[i - 1]!).toBe(true);
    }

    const firstTs = parseUuidV7Timestamp(ids[0]!).getTime();
    expect(firstTs).toBeGreaterThanOrEqual(before);
    expect(firstTs).toBeLessThanOrEqual(after + 10);
  });

  it("orders explicit timestamps chronologically", () => {
    const earlier = uuidv7(1_700_000_000_000);
    const later = uuidv7(1_700_000_001_000);
    expect(earlier < later).toBe(true);
    expect(parseUuidV7Timestamp(earlier).getTime()).toBe(1_700_000_000_000);
    expect(parseUuidV7Timestamp(later).getTime()).toBe(1_700_000_001_000);
  });
});
