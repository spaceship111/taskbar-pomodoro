import { createTimer, formatClock } from "./timer.js";
import { loadSettings, saveSettings, loadStats, saveStats } from "./store.js";
import { fetchGoogleEvents, fetchIcalEvents, selectAgenda, formatRange, remainingLabel, startsInLabel, formatTime, inAgendaWindow, windowForAgenda } from "./calendar.js";
import { playChime, primeAudio } from "./audio.js";

const CIRCUMFERENCE = 2 * Math.PI * 118;
const MODE_CUTE = {
  focus: "Focus time",
  "short-break": "Stretch break",
  "long-break": "Nap break",
};
const MODE_SHORT = {
  focus: "Focus",
  "short-break": "Stretch",
  "long-break": "Nap",
};
const LAYOUT_KEY = "pomodoro-layout";
const FRAME_KEY = "pomodoro-frame-js";
const TINY_WINDOW = { width: 380, height: 100 };
const PIN_KEY = "pomodoro-pinned";
let windowPinned = localStorage.getItem(PIN_KEY) !== "0";

const els = {
  body: document.body,
  clockMin: document.getElementById("clock-min"),
  clockSec: document.getElementById("clock-sec"),
  ring: document.getElementById("ring"),
  toggle: document.getElementById("toggle"),
  reset: document.getElementById("reset"),
  skip: document.getElementById("skip"),
  modeLabel: document.getElementById("mode-label"),
  phaseHint: document.getElementById("phase-hint"),
  sessionMeta: document.getElementById("session-meta"),
  wallClock: document.getElementById("wall-clock"),
  taskTitle: document.getElementById("task-title"),
  taskSub: document.getElementById("task-sub"),
  taskKicker: document.getElementById("task-kicker"),
  taskInput: document.getElementById("task-input"),
  eventList: document.getElementById("event-list"),
  calStatus: document.getElementById("cal-status"),
  settings: document.getElementById("settings"),
  settingsForm: document.getElementById("settings-form"),
  toast: document.getElementById("toast"),
};

let settings = loadSettings();
if (!localStorage.getItem("pomodoro-autostart-v2")) {
  settings.autoStart = true;
  saveSettings(settings);
  localStorage.setItem("pomodoro-autostart-v2", "1");
}
if (!settings.googleClientId && import.meta.env.VITE_GOOGLE_CLIENT_ID) {
  settings.googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;
}

let googleToken = "";
let googleClient = null;
let events = [];
let agenda = { current: null, upcoming: [], allDay: [] };
let taskDirty = false;
let toastTimer;
let lastSyncAt = 0;
let lastSyncReason = "";
let calendarReady = false;
let refreshInFlight = false;

const timer = createTimer({
  getDurations: () => ({
    focus: settings.focusMin,
    shortBreak: settings.shortBreakMin,
    longBreak: settings.longBreakMin,
    longBreakEvery: settings.longBreakEvery,
  }),
  autoStart: () => settings.autoStart,
  onSessionStart: (snap) => {
    if (snap.mode === "focus") setTimeout(() => pullCalendarForFocus(), 0);
  },
  onComplete: (mode) => {
    saveStats(timer.stats());
    if (settings.sound && !hostAvailable()) playChime(mode);
    if (settings.notify) notify(mode);
    raiseTaskbarAlarm(mode);
  },
});

timer.restoreStats(loadStats());
document.title = "Pomodoro";

document.getElementById("toggle").addEventListener("click", () => {
  primeAudio();
  clearTaskbarAlarm();
  const snap = timer.snapshot();
  render(snap.status === "running" ? timer.pause() : timer.start());
});
document.getElementById("reset").addEventListener("click", () => {
  clearTaskbarAlarm();
  render(timer.reset());
});
document.getElementById("skip").addEventListener("click", () => {
  clearTaskbarAlarm();
  render(timer.skip());
});
document.getElementById("open-settings").addEventListener("click", openSettings);
document.getElementById("pin-window").addEventListener("click", pinWindow);
document.getElementById("layout-toggle").addEventListener("click", () => {
  setLayout(document.body.dataset.layout === "tiny" ? "full" : "tiny");
});
document.getElementById("tiny-toggle").addEventListener("click", () => {
  document.getElementById("toggle").click();
});
document.getElementById("tiny-skip").addEventListener("click", () => {
  document.getElementById("skip").click();
});
document.getElementById("tiny-full").addEventListener("click", () => setLayout("full"));
document.getElementById("tiny-bar").addEventListener("dblclick", (event) => {
  if (event.target.closest("button")) return;
  setLayout("full");
});
const tinyDrag = { active: false, x: 0, y: 0 };
document.getElementById("tiny-bar").addEventListener("pointerdown", (event) => {
  if (!hostAvailable() || event.button !== 0 || event.target.closest("button")) return;
  tinyDrag.active = true;
  tinyDrag.x = event.screenX;
  tinyDrag.y = event.screenY;
  event.currentTarget.setPointerCapture(event.pointerId);
});
document.getElementById("tiny-bar").addEventListener("pointermove", (event) => {
  if (!tinyDrag.active) return;
  const dx = event.screenX - tinyDrag.x;
  const dy = event.screenY - tinyDrag.y;
  tinyDrag.x = event.screenX;
  tinyDrag.y = event.screenY;
  if (!dx && !dy) return;
  window.chrome.webview.postMessage({ type: "move", dx, dy });
});
function endTinyDrag() {
  tinyDrag.active = false;
}
document.getElementById("tiny-bar").addEventListener("pointerup", endTinyDrag);
document.getElementById("tiny-bar").addEventListener("pointercancel", endTinyDrag);
document.getElementById("close-settings").addEventListener("click", closeSettings);
els.settings.addEventListener("click", (event) => {
  if (event.target === els.settings) closeSettings();
});
document.getElementById("refresh-cal").addEventListener("click", () => refreshCalendar({ manual: true }));
document.getElementById("connect-google").addEventListener("click", connectGoogle);
document.getElementById("disconnect-cal").addEventListener("click", disconnectCalendar);

document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    clearTaskbarAlarm();
    render(timer.setMode(chip.dataset.mode));
  });
});

try {
  paintPinButton();
  if (hostAvailable()) window.chrome.webview.postMessage({ type: "pin", on: windowPinned });
  else if (!windowPinned) fetch("/api/pin?on=0").catch(() => {});
  if (localStorage.getItem(LAYOUT_KEY) === "tiny") setLayout("tiny");
} catch (error) {
  console.error(error);
}

els.taskInput.addEventListener("input", () => {
  taskDirty = Boolean(els.taskInput.value.trim());
  paintTask();
});

els.settingsForm.addEventListener("submit", (event) => {
  event.preventDefault();
  persistSettingsFromForm({ resetTimer: true });
  closeSettings();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeSettings();
    return;
  }
  if (event.target.matches("input, textarea")) return;
  if (event.code === "Space") {
    if (event.target.closest("button")) return;
    event.preventDefault();
    document.getElementById("toggle").click();
  } else if (event.key.toLowerCase() === "r") {
    document.getElementById("reset").click();
  } else if (event.key.toLowerCase() === "s") {
    document.getElementById("skip").click();
  }
});

try {
  fillSettingsForm();
} catch {
  // Settings fields can still be filled when Tweak is opened.
}
try {
  render(timer.snapshot());
} catch (error) {
  console.error(error);
}
setInterval(() => {
  try {
    render(timer.tick());
  } catch (error) {
    console.error(error);
  }
}, 200);
setInterval(() => {
  updateWallClock();
  followClock();
}, 1000);
updateWallClock();
refreshCalendar();

function persistSettingsFromForm({ resetTimer = false, quiet = false } = {}) {
  const form = new FormData(els.settingsForm);
  settings = {
    ...settings,
    focusMin: num(form.get("focusMin"), 25),
    shortBreakMin: num(form.get("shortBreakMin"), 5),
    longBreakMin: num(form.get("longBreakMin"), 15),
    longBreakEvery: num(form.get("longBreakEvery"), 4),
    autoStart: form.get("autoStart") === "on",
    sound: form.get("sound") === "on",
    notify: form.get("notify") === "on",
    followCalendar: form.get("followCalendar") === "on",
    icalUrl: String(form.get("icalUrl") || "").trim(),
    googleClientId: String(form.get("googleClientId") || "").trim(),
  };
  if (settings.icalUrl && settings.source !== "google") settings.source = "ical";
  if (settings.icalUrl && !googleToken) settings.source = "ical";
  saveSettings(settings);
  if (settings.notify) Notification.requestPermission().catch(() => {});
  if (resetTimer) {
    clearTaskbarAlarm();
    render(timer.reset());
  }
  refreshCalendar();
  if (!quiet) showToast("Saved");
}

function paintLayout(mode) {
  const tiny = mode === "tiny";
  document.body.dataset.layout = tiny ? "tiny" : "full";
  const button = document.getElementById("layout-toggle");
  if (!button) return;
  button.textContent = tiny ? "Full" : "Tiny";
  button.title = tiny ? "Restore the full window" : "Shrink to a menu-bar strip";
}

function rememberFullWindow() {
  if (window.outerHeight <= TINY_WINDOW.height + 24) return;
  localStorage.setItem(FRAME_KEY, JSON.stringify({
    x: window.screenX,
    y: window.screenY,
    w: window.outerWidth,
    h: window.outerHeight,
  }));
}

function hostAvailable() {
  return Boolean(window.chrome && window.chrome.webview);
}

function hostLayout(mode) {
  const id = String(Date.now()) + Math.random().toString().slice(2, 6);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      window.chrome.webview.removeEventListener("message", onMessage);
      resolve(false);
    }, 1500);
    function onMessage(event) {
      const data = event.data;
      if (!data || data.type !== "layout" || data.id !== id) return;
      clearTimeout(timer);
      window.chrome.webview.removeEventListener("message", onMessage);
      resolve(data.ok === true);
    }
    window.chrome.webview.addEventListener("message", onMessage);
    try {
      window.chrome.webview.postMessage({ type: "layout", mode, id });
    } catch {
      clearTimeout(timer);
      window.chrome.webview.removeEventListener("message", onMessage);
      resolve(false);
    }
  });
}

function placeTinyWindow() {
  const { width, height } = TINY_WINDOW;
  if (Math.abs(window.outerWidth - width) <= 2 && Math.abs(window.outerHeight - height) <= 2 && window.innerHeight < 80) return;
  window.resizeTo(width, height);
}

function placeFullWindow() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(FRAME_KEY) || "null"); } catch { saved = null; }
  if (!saved?.w || !saved?.h) return;
  window.resizeTo(saved.w, saved.h);
  window.moveTo(saved.x, saved.y);
}

async function setLayout(mode) {
  const previous = document.body.dataset.layout === "tiny" ? "tiny" : "full";
  const next = mode === "tiny" ? "tiny" : "full";
  if (next === "tiny") {
    closeSettings();
    rememberFullWindow();
  }
  paintLayout(next);
  if (hostAvailable()) {
    const ok = await hostLayout(next);
    if (!ok) {
      paintLayout(previous);
      showToast("Could not resize the window");
      return;
    }
    localStorage.setItem(LAYOUT_KEY, next);
    return;
  }
  if (next === "tiny") placeTinyWindow();
  else placeFullWindow();
  try {
    const response = await fetch(`/api/frame?mode=${next}`);
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error("resize");
    if (next === "tiny") placeTinyWindow();
    else placeFullWindow();
    localStorage.setItem(LAYOUT_KEY, next);
  } catch {
    paintLayout(previous);
    if (previous === "tiny") placeTinyWindow();
    else placeFullWindow();
    showToast("Could not resize the window");
  }
}

function paintPinButton() {
  const button = document.getElementById("pin-window");
  button.textContent = windowPinned ? "Unpin" : "Pin";
  button.title = windowPinned ? "Let this window sit behind others" : "Keep this window on top";
}

async function pinWindow() {
  const next = !windowPinned;
  if (hostAvailable()) {
    window.chrome.webview.postMessage({ type: "pin", on: next });
    windowPinned = next;
    localStorage.setItem(PIN_KEY, next ? "1" : "0");
    paintPinButton();
    showToast(next ? "Pinned on top" : "Unpinned");
    return;
  }
  try {
    const response = await fetch(`/api/pin?on=${next ? "1" : "0"}`);
    const data = await response.json();
    if (!data.pinned) {
      showToast("Could not update the window");
      return;
    }
    windowPinned = next;
    localStorage.setItem(PIN_KEY, next ? "1" : "0");
    paintPinButton();
    showToast(next ? "Pinned on top" : "Unpinned");
  } catch {
    showToast("Could not update the window");
  }
}

function openSettings() {
  fillSettingsForm();
  els.settings.hidden = false;
}

function closeSettings() {
  els.settings.hidden = true;
}

function fillSettingsForm() {
  const form = els.settingsForm;
  form.focusMin.value = settings.focusMin;
  form.shortBreakMin.value = settings.shortBreakMin;
  form.longBreakMin.value = settings.longBreakMin;
  form.longBreakEvery.value = settings.longBreakEvery;
  form.autoStart.checked = settings.autoStart;
  form.sound.checked = settings.sound;
  form.notify.checked = settings.notify;
  form.followCalendar.checked = settings.followCalendar;
  form.icalUrl.value = settings.icalUrl;
  form.googleClientId.value = settings.googleClientId;
}

function render(snap) {
  els.body.dataset.mode = snap.mode;
  els.body.dataset.status = snap.status;
  const clock = formatClock(snap.remainingMs);
  const cut = clock.lastIndexOf(":");
  els.clockMin.textContent = clock.slice(0, cut);
  els.clockSec.textContent = clock.slice(cut);
  els.modeLabel.textContent = MODE_CUTE[snap.mode] || snap.label;
  if (els.ring) els.ring.style.strokeDasharray = `${CIRCUMFERENCE * snap.progress} ${CIRCUMFERENCE}`;
  els.toggle.textContent = snap.status === "running" ? "Pause" : "Go";
  const tinyClock = document.getElementById("tiny-clock");
  const tinyMode = document.getElementById("tiny-mode");
  const tinyToggle = document.getElementById("tiny-toggle");
  const tinyProgress = document.getElementById("tiny-progress");
  if (tinyClock) tinyClock.textContent = formatClock(snap.remainingMs);
  if (tinyMode) tinyMode.textContent = MODE_SHORT[snap.mode] || snap.label;
  if (tinyToggle) tinyToggle.textContent = snap.status === "running" ? "Pause" : "Go";
  if (tinyProgress) tinyProgress.style.transform = `scaleX(${Math.min(1, Math.max(0, snap.progress))})`;
  els.phaseHint.textContent = phaseLine(snap);
  const doneInCycle = snap.completedFocus % settings.longBreakEvery;
  const remainingToLong = doneInCycle === 0 ? settings.longBreakEvery : settings.longBreakEvery - doneInCycle;
  els.sessionMeta.textContent = `${snap.pomodorosToday} tomato${snap.pomodorosToday === 1 ? "" : "es"} today · ${remainingToLong} to a long nap`;
  paintTomatoRow(remainingToLong, settings.longBreakEvery);
  document.querySelectorAll(".chip").forEach((chip) => {
    chip.classList.toggle("is-active", chip.dataset.mode === snap.mode);
  });
  paintTask();
  paintCalendarStatus();
  pushTaskbar(snap);
}

let taskbarAlarm = false;
let taskbarAlarmMode = "";
let taskbarAlarmTimer = 0;
let taskbarKey = "";

function clearTaskbarAlarm() {
  taskbarAlarm = false;
  taskbarAlarmMode = "";
  clearTimeout(taskbarAlarmTimer);
}

function raiseTaskbarAlarm(finishedMode) {
  taskbarAlarm = true;
  taskbarAlarmMode = finishedMode || "";
  clearTimeout(taskbarAlarmTimer);
  if (settings.autoStart) {
    taskbarAlarmTimer = setTimeout(() => {
      taskbarAlarm = false;
      pushTaskbar(timer.snapshot());
    }, 8000);
  }
  pushTaskbar(timer.snapshot());
}

function pushTaskbar(snap) {
  if (!hostAvailable()) return;
  const seconds = Math.max(0, Math.round(snap.remainingMs / 1000));
  const duration = Math.max(1, Math.round(snap.durationMs / 1000));
  const minuteMark = Math.ceil(seconds / 60);
  const fill = Math.max(0, Math.min(1000, Math.round((duration - minuteMark * 60) * 1000 / duration)));
  const mode = taskbarAlarm && taskbarAlarmMode ? taskbarAlarmMode : snap.mode;
  const shown = seconds < 60 ? seconds : minuteMark;
  const key = [mode, snap.status, shown, fill, taskbarAlarm ? 1 : 0].join("|");
  if (key === taskbarKey) return;
  taskbarKey = key;
  try {
    window.chrome.webview.postMessage({
      type: "timer",
      mode,
      status: snap.status,
      seconds,
      fill,
      sound: settings.sound !== false,
      alarm: taskbarAlarm,
    });
  } catch {
    taskbarKey = "";
  }
}

function phaseLine(snap) {
  if (snap.mode === "focus") {
    if (snap.status === "running") return "You've got this, little tomato.";
    if (snap.status === "paused") return "Holding the juice.";
    return "Ready to grow this tomato?";
  }
  if (snap.status === "running") {
    return snap.mode === "long-break" ? "A proper little nap." : "Sip water. Stretch. Soften.";
  }
  if (snap.status === "paused") return "Break paused — still yours.";
  return snap.mode === "long-break" ? "Long nap whenever you are." : "A tiny stretch is waiting.";
}

function paintTomatoRow(remainingToLong, every) {
  const row = document.getElementById("tomato-row");
  if (!row) return;
  const filled = Math.max(0, every - remainingToLong) % every;
  row.innerHTML = Array.from({ length: every }, (_, index) => {
    const on = index < filled;
    return `<span class="mini-tomato${on ? "" : " is-empty"}"></span>`;
  }).join("");
}

function updateWallClock() {
  els.wallClock.textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
}

function followClock() {
  if (!events.length) {
    paintCalendarStatus();
    return;
  }
  agenda = selectAgenda(events.filter((event) => inAgendaWindow(event)), new Date());
  paintAgenda();
  const snap = timer.snapshot();
  if (!(snap.mode === "focus" && (snap.status === "running" || snap.status === "paused"))) {
    paintTask();
  }
  paintCalendarStatus();
}

function pullCalendarForFocus() {
  if (settings.source === "google" && googleClient) {
    googleClient.requestAccessToken({ prompt: "" });
    return;
  }
  refreshCalendar({ lockTask: true });
}

function applyAgenda(next, { lockTask = false } = {}) {
  if (lockTask && settings.followCalendar) {
    taskDirty = false;
    els.taskInput.value = "";
  }
  agenda = next;
  calendarReady = true;
}

async function refreshCalendar({ lockTask = false, manual = false } = {}) {
  if (refreshInFlight) return;
  refreshInFlight = true;
  try {
    if (settings.source === "google" && googleToken) {
      events = await loadGoogleWindow(googleToken);
    } else if (settings.icalUrl) {
      settings.source = "ical";
      events = await fetchIcalEvents(settings.icalUrl);
    } else {
      events = [];
    }
    events = events.filter((event) => inAgendaWindow(event));
    lastSyncAt = Date.now();
    lastSyncReason = lockTask ? "focus" : manual ? "manual" : "connect";
    applyAgenda(selectAgenda(events, new Date()), { lockTask });
    paintAgenda();
    paintTask();
    paintCalendarStatus();
    if (manual) showToast("Calendar updated");
  } catch (error) {
    els.calStatus.classList.remove("is-live");
    els.calStatus.textContent = error.message;
    if (manual) showToast(error.message);
  } finally {
    refreshInFlight = false;
  }
}

function paintCalendarStatus() {}

async function loadGoogleWindow(token) {
  const { start, end } = windowForAgenda(new Date(), 2);
  return fetchGoogleEvents(token, {
    timeMin: start.toISOString(),
    timeMax: end.toISOString(),
  });
}

function paintAgenda() {
  const items = [];
  if (agenda.current) items.push({ event: agenda.current, current: true });
  for (const event of agenda.upcoming) items.push({ event, current: false });
  for (const event of agenda.allDay) items.push({ event, current: false, allDay: true });

  if (!items.length) {
    els.eventList.innerHTML = "<li><span class='when'>🌱</span><span>No plans on the vine yet.</span></li>";
    return;
  }

  els.eventList.innerHTML = items
    .slice(0, 8)
    .map(({ event, current }) => {
      const when = event.allDay ? "all day" : formatTime(event.start);
      return `<li class="${current ? "is-current" : ""}">
        <span class="when">${escapeHtml(when)}</span>
        <span class="title">${escapeHtml(event.title)}</span>
      </li>`;
    })
    .join("");
}

function paintTask() {
  const custom = els.taskInput.value.trim();
  if (taskDirty && custom) {
    els.taskKicker.textContent = "This tomato";
    els.taskTitle.textContent = custom;
    els.taskSub.textContent = agenda.current
      ? `On the calendar: ${agenda.current.title} · ${formatRange(agenda.current.start, agenda.current.end)}`
      : "Your own note — clear it to let the calendar pick.";
    return;
  }
  if (agenda.current) {
    els.taskKicker.textContent = "Right now";
    els.taskTitle.textContent = agenda.current.title;
    els.taskSub.textContent = `${formatRange(agenda.current.start, agenda.current.end)} · ${remainingLabel(agenda.current)}`;
    return;
  }
  if (agenda.upcoming[0]) {
    const next = agenda.upcoming[0];
    els.taskKicker.textContent = "Up next";
    els.taskTitle.textContent = next.title;
    els.taskSub.textContent = `${formatRange(next.start, next.end)} · ${startsInLabel(next)}`;
    return;
  }
  els.taskKicker.textContent = "This tomato";
  els.taskTitle.textContent = "What are we growing?";
  els.taskSub.textContent = settings.source === "none"
    ? "Connect Google Calendar and the next focus will pick up whatever you are in."
    : "Nothing timed right now. Scribble a note or wait for the next block.";
}

async function connectGoogle() {
  persistSettingsFromForm({ quiet: true });
  if (!settings.googleClientId) {
    showToast("Add a Google OAuth client ID first.");
    return;
  }
  try {
    await waitForGoogle();
    googleClient = window.google.accounts.oauth2.initTokenClient({
      client_id: settings.googleClientId,
      scope: "https://www.googleapis.com/auth/calendar.readonly",
      callback: async (response) => {
        if (response.error) {
          showToast(response.error);
          return;
        }
        googleToken = response.access_token;
        settings.source = "google";
        saveSettings(settings);
        const snap = timer.snapshot();
        await refreshCalendar({
          lockTask: snap.mode === "focus" && snap.status === "running",
        });
      },
    });
    googleClient.requestAccessToken({ prompt: "consent" });
  } catch (error) {
    showToast(error.message);
  }
}

function disconnectCalendar() {
  googleToken = "";
  settings.source = "none";
  settings.icalUrl = "";
  els.settingsForm.icalUrl.value = "";
  saveSettings(settings);
  events = [];
  agenda = { current: null, upcoming: [], allDay: [] };
  lastSyncAt = 0;
  lastSyncReason = "";
  calendarReady = false;
  paintAgenda();
  paintTask();
  paintCalendarStatus();
  showToast("Disconnected");
}

function notify(mode) {
  if (Notification.permission !== "granted") return;
  const next = timer.snapshot();
  const title = mode === "focus" ? "Focus complete" : "Break complete";
  new Notification(title, { body: `Next: ${next.label}` });
}

function waitForGoogle() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) {
      resolve();
      return;
    }
    const started = Date.now();
    const id = setInterval(() => {
      if (window.google?.accounts?.oauth2) {
        clearInterval(id);
        resolve();
      } else if (Date.now() - started > 8000) {
        clearInterval(id);
        reject(new Error("Google sign-in script did not load."));
      }
    }, 50);
  });
}

function showToast(message) {
  els.toast.hidden = false;
  els.toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2400);
}

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

trySilentGoogle();

async function trySilentGoogle() {
  if (settings.source !== "google" || !settings.googleClientId) return;
  try {
    await waitForGoogle();
    googleClient = window.google.accounts.oauth2.initTokenClient({
      client_id: settings.googleClientId,
      scope: "https://www.googleapis.com/auth/calendar.readonly",
      callback: async (response) => {
        if (response.error || !response.access_token) return;
        googleToken = response.access_token;
        const snap = timer.snapshot();
        await refreshCalendar({
          lockTask: snap.mode === "focus" && snap.status === "running",
        });
      },
    });
    googleClient.requestAccessToken({ prompt: "" });
  } catch {
    // User can sign in from Settings.
  }
}
