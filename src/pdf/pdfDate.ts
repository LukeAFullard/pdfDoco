// PDF dates look like D:YYYYMMDDHHmmSSOHH'mm' (every part after the year optional), where
// O is +, - or Z. The wall-clock time and the offset are both worth showing: the offset is
// the writer's time zone, which is exactly what Privacy X-Ray wants people to notice.

export interface ParsedPdfDate {
  /** The instant, correctly shifted by the offset when one is given. */
  date: Date;
  /** The writer's wall-clock time, stored as if it were UTC (for display only). */
  wallClock: Date;
  /** Minutes east of UTC, or null when the date carries no time zone. */
  offsetMinutes: number | null;
}

const PDF_DATE =
  /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([Zz])|([+-])(\d{2})'?(?:(\d{2})'?)?)?/;

export function parsePdfDateString(raw: string | undefined | null): ParsedPdfDate | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  const m = value.match(PDF_DATE);
  if (!m) {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return { date: parsed, wallClock: parsed, offsetMinutes: null };
  }
  const wallMs = Date.UTC(
    Number(m[1]),
    Math.max(0, Number(m[2] ?? "1") - 1),
    Number(m[3] ?? "1"),
    Number(m[4] ?? "0"),
    Number(m[5] ?? "0"),
    Number(m[6] ?? "0")
  );
  if (Number.isNaN(wallMs)) return null;
  let offsetMinutes: number | null = null;
  if (m[7]) offsetMinutes = 0;
  else if (m[8]) {
    const sign = m[8] === "-" ? -1 : 1;
    offsetMinutes = sign * (Number(m[9]) * 60 + Number(m[10] ?? "0"));
  }
  return {
    date: new Date(wallMs - (offsetMinutes ?? 0) * 60_000),
    wallClock: new Date(wallMs),
    offsetMinutes,
  };
}

function formatOffset(minutes: number): string {
  if (minutes === 0) return "UTC";
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `UTC${sign}${hh}:${mm}`;
}

/**
 * Human-readable form of a PDF date as the writer's clock showed it, with its time zone,
 * e.g. "21 Dec 2026, 20:49 (UTC+13:00)". Returns the input unchanged when it can't be read.
 */
export function formatPdfDate(raw: string | undefined | null, locale?: string): string {
  const parsed = parsePdfDateString(raw);
  if (!parsed) return typeof raw === "string" ? raw : "";
  const text = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(parsed.wallClock);
  const zone = parsed.offsetMinutes === null ? "no time zone" : formatOffset(parsed.offsetMinutes);
  return `${text} (${zone})`;
}
