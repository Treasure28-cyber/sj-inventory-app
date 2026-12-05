"use client";

import { useEffect, useState } from "react";
import { actionFeedbackPreferenceKeys } from "@/lib/action-feedback";

export function FeedbackPreferences() {
  const [sound, setSound] = useState(false);
  const [vibration, setVibration] = useState(false);
  useEffect(() => {
    setSound(localStorage.getItem(actionFeedbackPreferenceKeys.sound) === "on");
    setVibration(localStorage.getItem(actionFeedbackPreferenceKeys.vibration) === "on");
  }, []);

  function save(key: string, enabled: boolean) {
    localStorage.setItem(key, enabled ? "on" : "off");
  }

  return <section className="mt-5 rounded-2xl border border-border bg-white p-5 sm:p-6">
    <h2 className="text-sm font-semibold text-foreground">Action feedback</h2>
    <p className="mt-1 text-sm text-muted">Optional feedback when an action is saved. Both options start off.</p>
    <div className="mt-4 grid gap-3 sm:grid-cols-2">
      <label className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-3 text-sm">
        <input type="checkbox" checked={sound} onChange={(event) => { setSound(event.target.checked); save(actionFeedbackPreferenceKeys.sound, event.target.checked); }} /> Play a short sound
      </label>
      <label className="flex min-h-12 items-center gap-3 rounded-xl border border-border px-3 text-sm">
        <input type="checkbox" checked={vibration} onChange={(event) => { setVibration(event.target.checked); save(actionFeedbackPreferenceKeys.vibration, event.target.checked); }} /> Vibrate on this device
      </label>
    </div>
  </section>;
}
