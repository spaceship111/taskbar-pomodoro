import { test } from "node:test";
import assert from "node:assert/strict";
import { selectAgenda, formatRange, normalizeGoogleEvent, inAgendaWindow, calendarBlockChanged } from "./calendar.js";

test("picks the current timed event and upcoming list", () => {
  const events = [
    { title: "Earlier", start: new Date("2026-08-25T01:00:00+08:00"), end: new Date("2026-08-25T02:00:00+08:00"), allDay: false },
    { title: "Now", start: new Date("2026-08-25T13:30:00+08:00"), end: new Date("2026-08-25T17:00:00+08:00"), allDay: false },
    { title: "Later", start: new Date("2026-08-25T17:00:00+08:00"), end: new Date("2026-08-25T17:15:00+08:00"), allDay: false },
    { title: "All day", start: new Date("2026-08-25T00:00:00"), end: new Date("2026-08-26T00:00:00"), allDay: true },
  ];
  const agenda = selectAgenda(events, new Date("2026-08-25T14:00:00+08:00"));
  assert.equal(agenda.current.title, "Now");
  assert.equal(agenda.upcoming[0].title, "Later");
  assert.equal(agenda.allDay[0].title, "All day");
});

test("current event switches as the clock moves through the day", () => {
  const events = [
    { id: "a", title: "Check Emails", start: new Date("2026-08-31T10:00:00+08:00"), end: new Date("2026-08-31T10:30:00+08:00"), allDay: false },
    { id: "b", title: "Talk to JC", start: new Date("2026-08-31T10:30:00+08:00"), end: new Date("2026-08-31T11:30:00+08:00"), allDay: false },
  ];
  const morning = selectAgenda(events, new Date("2026-08-31T10:10:00+08:00"));
  const later = selectAgenda(events, new Date("2026-08-31T10:35:00+08:00"));
  assert.equal(morning.current.title, "Check Emails");
  assert.equal(later.current.title, "Talk to JC");
  assert.equal(calendarBlockChanged(morning.current, later.current), true);
});

test("overlapping events prefer the one that started later", () => {
  const events = [
    { title: "Long block", start: new Date("2026-08-27T00:00:00+08:00"), end: new Date("2026-08-27T02:00:00+08:00"), allDay: false },
    { title: "IT review", start: new Date("2026-08-27T01:00:00+08:00"), end: new Date("2026-08-27T02:00:00+08:00"), allDay: false },
  ];
  const agenda = selectAgenda(events, new Date("2026-08-27T01:15:00+08:00"));
  assert.equal(agenda.current.title, "IT review");
});

test("agenda window keeps today and drops old events", () => {
  const now = new Date("2026-09-01T12:00:00+08:00");
  const today = { title: "Today", start: new Date("2026-09-01T09:00:00+08:00"), end: new Date("2026-09-01T10:00:00+08:00"), allDay: false };
  const old = { title: "Old", start: new Date("2020-01-01T00:00:00+08:00"), end: new Date("2020-01-02T00:00:00+08:00"), allDay: true };
  assert.equal(inAgendaWindow(today, now), true);
  assert.equal(inAgendaWindow(old, now), false);
});

test("normalizes Google Calendar API events", () => {
  const event = normalizeGoogleEvent({
    id: "abc",
    summary: "Check Emails",
    start: { dateTime: "2026-08-31T10:00:00+08:00" },
    end: { dateTime: "2026-08-31T10:30:00+08:00" },
    htmlLink: "https://calendar.google.com/event",
  });
  assert.equal(event.title, "Check Emails");
  assert.equal(event.allDay, false);
  assert.match(formatRange(event.start, event.end), /\d{2}:\d{2} – \d{2}:\d{2}/);
});
