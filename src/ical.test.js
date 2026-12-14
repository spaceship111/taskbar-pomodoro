import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs, assertAllowedIcalUrl, zonedTimeToUtc } from "./ical.js";

const SAMPLE = `BEGIN:VCALENDAR
VERSION:2.0
X-WR-TIMEZONE:Asia/Hong_Kong
BEGIN:VEVENT
DTSTART:20260825T010000Z
DTEND:20260825T012000Z
UID:email-block
SUMMARY:Quick start + clear emails
DESCRIPTION:Triage inbox and clear important emails.
END:VEVENT
BEGIN:VEVENT
DTSTART;TZID=Asia/Hong_Kong:20260825T133000
DTEND;TZID=Asia/Hong_Kong:20260825T170000
UID:finance
SUMMARY:Financial data (main focus)
DESCRIPTION:Main deep-work block
END:VEVENT
BEGIN:VEVENT
DTSTART;VALUE=DATE:20260901
DTEND;VALUE=DATE:20260902
UID:holiday
SUMMARY:All day note
END:VEVENT
END:VCALENDAR`;

test("parses UTC and zoned timed events", () => {
  const events = parseIcs(SAMPLE);
  assert.equal(events.length, 3);
  assert.equal(events[0].title, "Quick start + clear emails");
  assert.equal(events[0].start.toISOString(), "2026-08-25T01:00:00.000Z");
  assert.equal(events[0].end.toISOString(), "2026-08-25T01:20:00.000Z");

  assert.equal(events[1].title, "Financial data (main focus)");
  assert.equal(events[1].start.toISOString(), "2026-08-25T05:30:00.000Z");
  assert.equal(events[1].end.toISOString(), "2026-08-25T09:00:00.000Z");
  assert.equal(events[2].allDay, true);
});

test("Hong Kong wall time converts to UTC", () => {
  const utc = zonedTimeToUtc("2026-08-25T09:00:00", "Asia/Hong_Kong");
  assert.equal(utc.toISOString(), "2026-08-25T01:00:00.000Z");
});

test("rejects non-Google calendar URLs", () => {
  assert.throws(() => assertAllowedIcalUrl("https://example.com/cal.ics"));
  assert.doesNotThrow(() =>
    assertAllowedIcalUrl("https://calendar.google.com/calendar/ical/example%40gmail.com/private-abc/basic.ics"),
  );
});
