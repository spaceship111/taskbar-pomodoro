# Pomodoro

A local focus timer that follows Google Calendar through the day. Connect once; the app keeps watching your events and remembers the connection.

## Open the app

Double-click **Pomodoro** on the desktop, or:

```powershell
cd E:\project\pomodoro
npm start
```

That starts a local server and opens a standalone window. The calendar is checked when you start a 25-minute focus session, not on a background timer.

Create the desktop shortcut (once):

```powershell
npm run shortcut
```

## Calendar

**iCal (simplest, stays saved).** Google Calendar → Settings → your calendar → Integrate calendar → copy **Secret address in iCal format** → paste it in Settings → Save.

**Google sign-in.** Enable the Calendar API, create an OAuth client ID (Web application), add `http://localhost:5173` as an authorized JavaScript origin, then Sign in with Google.

The app checks Google Calendar when you start a new focus session (and if you click Refresh). Turn on **Use the current calendar event when a focus session starts** to fill the task from whatever is on the calendar at that moment.

Keyboard: Space starts or pauses, `R` resets, `S` skips.
