const ALLOWED_ICAL_HOSTS = new Set([
  "calendar.google.com",
  "www.google.com",
  "calendar.googleusercontent.com",
  "www.calendar.google.com",
]);

export function assertAllowedIcalUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("That does not look like a valid URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("Calendar URL must use https.");
  }
  if (!ALLOWED_ICAL_HOSTS.has(parsed.hostname)) {
    throw new Error("Only Google Calendar iCal URLs are allowed.");
  }
  return parsed.toString();
}

export function parseIcs(text) {
  const unfolded = unfold(text);
  const events = [];
  let current = null;

  for (const rawLine of unfolded.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line) continue;
    if (line === "BEGIN:VEVENT") {
      current = {};
      continue;
    }
    if (line === "END:VEVENT") {
      const event = toEvent(current);
      if (event) events.push(event);
      current = null;
      continue;
    }
    if (!current) continue;

    const splitAt = line.indexOf(":");
    if (splitAt === -1) continue;
    const namePart = line.slice(0, splitAt);
    const value = unescapeIcs(line.slice(splitAt + 1));
    const [name, ...paramParts] = namePart.split(";");
    const params = Object.fromEntries(
      paramParts.map((part) => {
        const eq = part.indexOf("=");
        return eq === -1 ? [part.toUpperCase(), ""] : [part.slice(0, eq).toUpperCase(), part.slice(eq + 1)];
      }),
    );
    const key = name.toUpperCase();
    current[key] = { value, params };
  }

  events.sort((a, b) => a.start - b.start);
  return events;
}

function unfold(text) {
  return String(text).replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
}

function unescapeIcs(value) {
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function toEvent(raw) {
  if (!raw?.DTSTART) return null;
  const start = parseIcsDate(raw.DTSTART);
  const end = raw.DTEND ? parseIcsDate(raw.DTEND) : { date: new Date(start.date.getTime() + 60 * 60 * 1000), allDay: start.allDay };
  if (raw.STATUS?.value?.toUpperCase() === "CANCELLED") return null;
  return {
    id: raw.UID?.value || `${start.date.toISOString()}-${raw.SUMMARY?.value || "event"}`,
    title: raw.SUMMARY?.value || "(No title)",
    description: raw.DESCRIPTION?.value || "",
    location: raw.LOCATION?.value || "",
    link: raw.URL?.value || "",
    start: start.date,
    end: end.date,
    allDay: start.allDay,
  };
}

function parseIcsDate(field) {
  const tzid = field.params.TZID;
  const value = field.value;
  if (field.params.VALUE === "DATE" || /^\d{8}$/.test(value)) {
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(4, 6));
    const day = Number(value.slice(6, 8));
    return { date: new Date(year, month - 1, day), allDay: true };
  }

  const match = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!match) {
    const fallback = new Date(value);
    return { date: fallback, allDay: false };
  }
  const [, y, mo, d, h, mi, s, z] = match;
  if (z) {
    return { date: new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)), allDay: false };
  }
  const naive = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  if (tzid) {
    return { date: zonedTimeToUtc(naive, tzid), allDay: false };
  }
  return { date: new Date(naive), allDay: false };
}

export function zonedTimeToUtc(naiveIso, timeZone) {
  const asUtc = new Date(`${naiveIso}Z`);
  const offsetMs = tzOffsetMs(asUtc, timeZone);
  let utc = new Date(asUtc.getTime() - offsetMs);
  const secondOffset = tzOffsetMs(utc, timeZone);
  if (secondOffset !== offsetMs) {
    utc = new Date(asUtc.getTime() - secondOffset);
  }
  return utc;
}

function tzOffsetMs(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - date.getTime();
}
