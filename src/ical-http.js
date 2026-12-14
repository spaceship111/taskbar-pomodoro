import { assertAllowedIcalUrl, parseIcs } from "./ical.js";

export async function handleIcal(req, res) {
  res.setHeader("Content-Type", "application/json");
  try {
    const requestUrl = new URL(req.url, "http://localhost");
    const icsUrl = requestUrl.searchParams.get("url");
    if (!icsUrl) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: "Missing calendar URL." }));
      return;
    }
    const allowed = assertAllowedIcalUrl(icsUrl);
    const response = await fetch(allowed, {
      headers: { "User-Agent": "pomodoro-timer/1.0" },
    });
    if (!response.ok) {
      res.statusCode = 502;
      res.end(JSON.stringify({ error: `Google Calendar returned ${response.status}. Check the iCal URL.` }));
      return;
    }
    const text = await response.text();
    if (text.length > 2_000_000) {
      res.statusCode = 413;
      res.end(JSON.stringify({ error: "Calendar file is too large." }));
      return;
    }
    const events = parseIcs(text).map((event) => ({
      ...event,
      start: event.start.toISOString(),
      end: event.end.toISOString(),
    }));
    res.end(JSON.stringify({ events }));
  } catch (error) {
    res.statusCode = 400;
    res.end(JSON.stringify({ error: error.message || "Could not load calendar." }));
  }
}
