import { describe, expect, test } from "bun:test";
import { dueBadge } from "../src/util/duebadge.ts";

// Pin "now" to a known local time: 2026-05-04 10:00:00 local.
function fixedNow(): Date {
  const d = new Date();
  d.setFullYear(2026, 4, 4); // month is 0-indexed: 4 = May
  d.setHours(10, 0, 0, 0);
  return d;
}

describe("dueBadge", () => {
  test("days in the future", () => {
    expect(dueBadge("2026-05-10", fixedNow())).toEqual({
      text: "6d",
      overdue: false,
    });
    expect(dueBadge("2026-05-05", fixedNow())).toEqual({
      text: "1d",
      overdue: false,
    });
  });

  test("days in the past are negative and overdue", () => {
    expect(dueBadge("2026-05-03", fixedNow())).toEqual({
      text: "-1d",
      overdue: true,
    });
    expect(dueBadge("2026-05-01", fixedNow())).toEqual({
      text: "-3d",
      overdue: true,
    });
  });

  test("today renders hours-left and is not overdue", () => {
    // 10:00 local on 2026-05-04: ~14h left until end of day.
    const b = dueBadge("2026-05-04", fixedNow());
    expect(b.text).toMatch(/^\d+h$/);
    expect(b.overdue).toBe(false);
    const hours = Number(b.text.slice(0, -1));
    expect(hours).toBeGreaterThanOrEqual(13);
    expect(hours).toBeLessThanOrEqual(15);
  });

  test("late on the due day still shows positive hours", () => {
    const lateNight = new Date();
    lateNight.setFullYear(2026, 4, 4);
    lateNight.setHours(23, 30, 0, 0);
    const b = dueBadge("2026-05-04", lateNight);
    expect(b.overdue).toBe(false);
    expect(b.text).toMatch(/^\dh$/);
  });
});
