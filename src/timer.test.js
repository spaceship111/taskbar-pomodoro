import { test } from "node:test";
import assert from "node:assert/strict";
import { createTimer, formatClock } from "./timer.js";

test("formatClock pads minutes and seconds", () => {
  assert.equal(formatClock(0), "00:00");
  assert.equal(formatClock(25 * 60 * 1000), "25:00");
  assert.equal(formatClock(90 * 1000), "01:30");
});

test("timer counts down and completes a focus session", () => {
  let now = 1_000_000;
  let completed = null;
  const timer = createTimer({
    now: () => now,
    getDurations: () => ({ focus: 1, shortBreak: 1, longBreak: 2, longBreakEvery: 4 }),
    onComplete: (mode) => {
      completed = mode;
    },
  });

  timer.start();
  now += 30 * 1000;
  let snap = timer.tick();
  assert.equal(snap.status, "running");
  assert.equal(snap.remainingMs, 30 * 1000);

  now += 30 * 1000;
  snap = timer.tick();
  assert.equal(completed, "focus");
  assert.equal(snap.mode, "short-break");
  assert.equal(snap.pomodorosToday, 1);
});

test("four focus sessions unlock a long break", () => {
  let now = 0;
  const timer = createTimer({
    now: () => now,
    getDurations: () => ({ focus: 1, shortBreak: 1, longBreak: 3, longBreakEvery: 4 }),
  });

  for (let i = 0; i < 4; i += 1) {
    timer.setMode("focus");
    timer.start();
    now += 60 * 1000;
    timer.tick();
  }

  assert.equal(timer.snapshot().mode, "long-break");
});

test("onSessionStart fires for a new session, not a resume", () => {
  let now = 0;
  const starts = [];
  const timer = createTimer({
    now: () => now,
    getDurations: () => ({ focus: 1, shortBreak: 1, longBreak: 1, longBreakEvery: 4 }),
    onSessionStart: (snap) => starts.push(snap.mode),
  });
  timer.start();
  now += 10 * 1000;
  timer.pause();
  timer.start();
  assert.deepEqual(starts, ["focus"]);
});

test("pause freezes remaining time", () => {
  let now = 0;
  const timer = createTimer({
    now: () => now,
    getDurations: () => ({ focus: 1, shortBreak: 1, longBreak: 1, longBreakEvery: 4 }),
  });
  timer.start();
  now += 20 * 1000;
  timer.pause();
  const paused = timer.snapshot().remainingMs;
  now += 40 * 1000;
  timer.tick();
  assert.equal(timer.snapshot().remainingMs, paused);
});
