/** Asia/Jerusalem wall-clock helpers (IMS publishes radar times in Israel local time). */

const ISRAEL_TZ = "Asia/Jerusalem";

const partsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: ISRAEL_TZ,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallTime(epochMs: number): WallTime {
  const out: Record<string, number> = {};
  for (const part of partsFormat.formatToParts(new Date(epochMs))) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return out as unknown as WallTime;
}

/** Israel's UTC offset in minutes at the given instant (+120 in winter, +180 in summer). */
export function israelOffsetMinutes(epochMs: number): number {
  const t = wallTime(epochMs);
  const asUtc = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second);
  return Math.round((asUtc - Math.floor(epochMs / 1000) * 1000) / 60000);
}

/** Parse 'YYYY-MM-DD HH:MM:SS' in Israel local time to epoch milliseconds. */
export function parseIsraelTime(text: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(text.trim());
  if (!m) throw new Error(`Unrecognised IMS timestamp: ${text}`);
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  let epoch = asUtc - israelOffsetMinutes(asUtc) * 60000;
  // The offset was sampled up to 3 h away from the real instant; correct across DST changes
  epoch = asUtc - israelOffsetMinutes(epoch) * 60000;
  return epoch;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** ISO 8601 with the Israel UTC offset, e.g. 2026-12-06T16:50:00+02:00. */
export function israelIso(epochMs: number): string {
  const t = wallTime(epochMs);
  const offset = israelOffsetMinutes(epochMs);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  const ms = ((epochMs % 1000) + 1000) % 1000;
  const fraction = ms ? `.${pad(ms, 3)}` : "";
  return (
    `${pad(t.year, 4)}-${pad(t.month)}-${pad(t.day)}T${pad(t.hour)}:${pad(t.minute)}:${pad(t.second)}` +
    `${fraction}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

/** HH:MM in Israel local time. */
export function israelHHMM(epochMs: number): string {
  const t = wallTime(epochMs);
  return `${pad(t.hour)}:${pad(t.minute)}`;
}
