export const MODES = {
  focus: { label: "Focus", next: "short-break" },
  "short-break": { label: "Short break", next: "focus" },
  "long-break": { label: "Long break", next: "focus" },
};

export function createTimer(options = {}) {
  const now = options.now || (() => Date.now());
  const getDurations = options.getDurations || (() => ({
    focus: 25,
    shortBreak: 5,
    longBreak: 15,
    longBreakEvery: 4,
  }));

  let mode = "focus";
  let status = "idle";
  let remainingMs = minutesToMs(getDurations().focus);
  let durationMs = remainingMs;
  let anchorRemaining = remainingMs;
  let startedAt = 0;
  let completedFocus = 0;
  let pomodorosToday = 0;
  let todayKey = dayKey(now());

  resetDuration();

  function durations() {
    return getDurations();
  }

  function resetDuration() {
    durationMs = modeDuration(mode, durations());
    remainingMs = durationMs;
    anchorRemaining = durationMs;
    startedAt = 0;
  }

  function snapshot() {
    rollDay();
    return {
      mode,
      status,
      remainingMs,
      durationMs,
      completedFocus,
      pomodorosToday,
      label: MODES[mode].label,
      progress: durationMs === 0 ? 0 : 1 - remainingMs / durationMs,
    };
  }

  function rollDay() {
    const key = dayKey(now());
    if (key !== todayKey) {
      todayKey = key;
      pomodorosToday = 0;
    }
  }

  function start() {
    if (status === "running") return snapshot();
    const resuming = status === "paused";
    if (remainingMs <= 0) resetDuration();
    startedAt = now();
    anchorRemaining = remainingMs;
    status = "running";
    if (!resuming) options.onSessionStart?.(snapshot());
    return snapshot();
  }

  function pause() {
    if (status !== "running") return snapshot();
    remainingMs = Math.max(0, anchorRemaining - (now() - startedAt));
    status = "paused";
    return snapshot();
  }

  function reset() {
    status = "idle";
    resetDuration();
    return snapshot();
  }

  function skip() {
    status = "idle";
    advance(false);
    return snapshot();
  }

  function setMode(nextMode) {
    if (!MODES[nextMode]) return snapshot();
    mode = nextMode;
    status = "idle";
    resetDuration();
    return snapshot();
  }

  function complete() {
    const finishedMode = mode;
    status = "idle";
    if (finishedMode === "focus") {
      completedFocus += 1;
      pomodorosToday += 1;
    }
    advance(true);
    options.onComplete?.(finishedMode, snapshot());
  }

  function advance(fromComplete) {
    const d = durations();
    if (mode === "focus") {
      const every = Math.max(1, d.longBreakEvery || 4);
      mode = completedFocus > 0 && completedFocus % every === 0 ? "long-break" : "short-break";
    } else {
      mode = "focus";
    }
    resetDuration();
    if (fromComplete && options.autoStart?.()) {
      start();
    }
  }

  function tick() {
    if (status !== "running") return snapshot();
    remainingMs = Math.max(0, anchorRemaining - (now() - startedAt));
    if (remainingMs <= 0) {
      remainingMs = 0;
      complete();
    }
    options.onTick?.(snapshot());
    return snapshot();
  }

  function restoreStats(stats) {
    if (typeof stats?.pomodorosToday === "number") pomodorosToday = stats.pomodorosToday;
    if (typeof stats?.completedFocus === "number") completedFocus = stats.completedFocus;
    if (stats?.todayKey) todayKey = stats.todayKey;
    rollDay();
    return snapshot();
  }

  function stats() {
    rollDay();
    return { pomodorosToday, completedFocus, todayKey };
  }

  return {
    start,
    pause,
    reset,
    skip,
    tick,
    setMode,
    snapshot,
    restoreStats,
    stats,
  };
}

export function minutesToMs(minutes) {
  return Math.max(1, Number(minutes) || 1) * 60 * 1000;
}

export function formatClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function dayKey(timestamp) {
  const d = new Date(timestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function modeDuration(mode, durations) {
  if (mode === "short-break") return minutesToMs(durations.shortBreak);
  if (mode === "long-break") return minutesToMs(durations.longBreak);
  return minutesToMs(durations.focus);
}
