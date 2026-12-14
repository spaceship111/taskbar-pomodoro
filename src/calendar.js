import { parseIcs } from "./ical.js";

export function windowForAgenda(now = new Date(), days = 2) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + days);
  return { start, end };
}

export function inAgendaWindow(event, now = new Date(), days = 2) {
  const { start, end } = windowForAgenda(now, days);
  return event.end > start && event.start < end;
}

export function eventId(event) {
  return event?.id || null;
}

export function calendarBlockChanged(previous, next) {
  return eventId(previous) !== eventId(next);
}

export function selectAgenda(events, now = new Date()) {
  const nowMs = now.getTime();
  const timed = events.filter((event) => !event.allDay);
  const current = timed
    .filter((event) => event.start.getTime() <= nowMs && nowMs < event.end.getTime())
    .sort((a, b) => b.start - a.start || a.end - b.end)[0] || null;
  const upcoming = timed
    .filter((event) => event.start.getTime() > nowMs)
    .sort((a, b) => a.start - b.start)
    .slice(0, 8);
  const allDay = events
    .filter((event) => event.allDay)
    .sort((a, b) => a.title.localeCompare(b.title));
  return { current, upcoming, allDay };
}

export function remainingLabel(event, now = new Date()) {
  const ms = event.end.getTime() - now.getTime();
  return humanDelta(ms) + " left";
}

export function startsInLabel(event, now = new Date()) {
  return "in " + humanDelta(event.start.getTime() - now.getTime());
}

export function formatTime(date) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

export function formatRange(start, end, allDay = false) {
  if (allDay) return "All day";
  return `${formatTime(start)} – ${formatTime(end)}`;
}

export function normalizeGoogleEvent(item) {
  const allDay = Boolean(item.start?.date && !item.start?.dateTime);
  const start = allDay ? startOfLocalDate(item.start.date) : new Date(item.start.dateTime);
  const end = allDay ? startOfLocalDate(item.end.date) : new Date(item.end.dateTime);
  return {
    id: item.id,
    title: item.summary || "(No title)",
    description: item.description || "",
    location: item.location || "",
    link: item.htmlLink || "",
    start,
    end,
    allDay,
  };
}

function startOfLocalDate(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function humanDelta(ms) {
  const total = Math.max(0, Math.round(ms / 60000));
  if (total < 1) return "less than a minute";
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (minutes === 0) return hours === 1 ? "1 hr" : `${hours} hr`;
  return `${hours} hr ${minutes} min`;
}

export async function fetchGoogleEvents(accessToken, { timeMin, timeMax, calendarId = "primary" }) {
  const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
  url.searchParams.set("singleEvents", "true");
  url.searchParams.set("orderBy", "startTime");
  url.searchParams.set("maxResults", "50");
  url.searchParams.set("timeMin", timeMin);
  url.searchParams.set("timeMax", timeMax);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Google Calendar error (${response.status}): ${body.slice(0, 180)}`);
  }
  const data = await response.json();
  return (data.items || []).map(normalizeGoogleEvent);
}

export async function fetchIcalEvents(icalUrl) {
  if (typeof window !== "undefined" && window.chrome && window.chrome.webview) {
    const text = await requestHostIcal(icalUrl);
    return parseIcs(text);
  }
  const url = new URL("/api/ical", window.location.origin);
  url.searchParams.set("url", icalUrl);
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not load calendar.");
  return (data.events || []).map((event) => ({
    ...event,
    start: new Date(event.start),
    end: new Date(event.end),
  }));
}

function requestHostIcal(icalUrl) {
  const id = String(Date.now()) + Math.random().toString().slice(2, 6);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.chrome.webview.removeEventListener("message", onMessage);
      reject(new Error("Could not load calendar."));
    }, 20000);
    function onMessage(event) {
      const data = event.data;
      if (!data || data.type !== "ical" || String(data.id) !== id) return;
      clearTimeout(timer);
      window.chrome.webview.removeEventListener("message", onMessage);
      if (data.ok && typeof data.text === "string") resolve(data.text);
      else reject(new Error(data.error || "Could not load calendar."));
    }
    window.chrome.webview.addEventListener("message", onMessage);
    window.chrome.webview.postMessage({ type: "ical", url: icalUrl, id });
  });
}
