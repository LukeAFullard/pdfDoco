import { describe, expect, it } from "vitest";
import { formatPdfDate, parsePdfDateString } from "./pdfDate";

describe("pdfDate", () => {
  it("reads a full date with a positive offset as the right instant", () => {
    const p = parsePdfDateString("D:20261221204926+13'00'");
    expect(p?.offsetMinutes).toBe(780);
    expect(p?.date.toISOString()).toBe("2026-12-21T07:49:26.000Z");
    expect(p?.wallClock.toISOString()).toBe("2026-12-21T20:49:26.000Z");
  });

  it("reads Z, negative offsets, and offsets without the trailing quote", () => {
    expect(parsePdfDateString("D:20261221204926Z")?.offsetMinutes).toBe(0);
    expect(parsePdfDateString("D:20240102030405-05'30")?.offsetMinutes).toBe(-330);
    expect(parsePdfDateString("D:20240102030405-05'30")?.date.toISOString()).toBe(
      "2024-01-02T08:34:05.000Z"
    );
  });

  it("accepts partial dates and dates without the D: prefix", () => {
    expect(parsePdfDateString("D:2019")?.date.toISOString()).toBe("2019-01-01T00:00:00.000Z");
    expect(parsePdfDateString("20190305")?.offsetMinutes).toBeNull();
  });

  it("formats with the writer's clock and time zone", () => {
    expect(formatPdfDate("D:20261221204926+13'00'", "en-GB")).toBe("21 Dec 2026, 20:49 (UTC+13:00)");
    expect(formatPdfDate("D:20261221204926Z", "en-GB")).toBe("21 Dec 2026, 20:49 (UTC)");
    expect(formatPdfDate("D:20261221204926", "en-GB")).toBe("21 Dec 2026, 20:49 (no time zone)");
  });

  it("leaves unreadable values alone", () => {
    expect(formatPdfDate("yesterday-ish")).toBe("yesterday-ish");
    expect(parsePdfDateString("")).toBeNull();
    expect(formatPdfDate(undefined)).toBe("");
  });
});
