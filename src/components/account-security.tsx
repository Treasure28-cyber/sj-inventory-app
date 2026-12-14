"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { passwordStrengthHint, validatePasswordChange } from "@/lib/password-rules";

export function AccountSecurity({ initialName, showPasswordNudge = false }: { initialName?: string; showPasswordNudge?: boolean }) {
  const supabase = createClient();
  const [name, setName] = useState(initialName ?? "");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [nameMessage, setNameMessage] = useState("");
  const [passwordMessage, setPasswordMessage] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [nameError, setNameError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [nudgeVisible, setNudgeVisible] = useState(showPasswordNudge);

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setNameError(""); setNameMessage(""); setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ data: { full_name: name.trim() } });
      if (error) throw error;
      setName(name.trim()); setNameMessage("Your name has been saved.");
    } catch {
      setNameError(navigator.onLine ? "Couldn't save your name. Please try again." : "You're offline. Reconnect and try again.");
    } finally { setBusy(false); }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPasswordError(""); setPasswordMessage(""); setPasswordSuccess(false);
    const ruleError = validatePasswordChange(current, next, confirmation);
    if (ruleError) { setPasswordError(ruleError); return; }
    if (!navigator.onLine) { setPasswordError("You're offline. Reconnect and try again."); return; }
    setBusy(true);
    try {
      const { data: { session: activeSession }, error: sessionError } = await supabase.auth.getSession();
      const user = activeSession?.user;
      const userError = sessionError;
      if (userError || !user?.email) throw new Error("account");
      const { error: verifyError } = await supabase.auth.signInWithPassword({ email: user.email, password: current });
      if (verifyError) { setPasswordError("Your current password couldn't be verified. Check it and try again."); return; }
      // Restore the session that was active before password verification, so the current device stays signed in.
      if (activeSession) {
        const { error: restoreError } = await supabase.auth.setSession({ access_token: activeSession.access_token, refresh_token: activeSession.refresh_token });
        if (restoreError) throw new Error("session");
      }
      const { error: updateError } = await supabase.auth.updateUser({ password: next });
      if (updateError) { setPasswordError("That password couldn't be used. Choose another password that meets the requirements."); return; }
      const { error: metadataError } = await supabase.auth.updateUser({ data: { password_changed_at: new Date().toISOString() } });
      if (metadataError) { setPasswordError("Your password changed, but we couldn't update its reminder. Please try again while online."); return; }
      const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
      if (signOutError) { setPasswordError("Your password changed, but other devices could not be signed out. Please try again while online."); return; }
      setCurrent(""); setNext(""); setConfirmation(""); setPasswordSuccess(true); setNudgeVisible(false);
    } catch {
      setPasswordError(navigator.onLine ? "Couldn't change your password. Please try again." : "You're offline. Reconnect and try again.");
    } finally { setBusy(false); }
  }

  const passwordField = (id: string, label: string, value: string, setValue: (value: string) => void) => <div>
    <label htmlFor={id} className="block text-sm font-medium text-foreground">{label}</label>
    <div className="mt-1 flex rounded-xl border border-border focus-within:ring-2 focus-within:ring-blue-200"><input id={id} type={visible[id] ? "text" : "password"} autoComplete={id === "current-password" ? "current-password" : "new-password"} value={value} onChange={(event) => setValue(event.target.value)} required className="min-h-11 min-w-0 flex-1 rounded-l-xl px-3 outline-none" /><button type="button" aria-label={`${visible[id] ? "Hide" : "Show"} ${label.toLowerCase()}`} onClick={() => setVisible((state) => ({ ...state, [id]: !state[id] }))} className="px-3 text-muted">{visible[id] ? <EyeOff size={18} /> : <Eye size={18} />}</button></div>
  </div>;

  return <>
    {nudgeVisible && <div role="status" className="mt-5 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p>Please set your own password. Go to <Link className="font-semibold underline" href="/settings#change-password">Settings &gt; Change password</Link>.</p><button type="button" aria-label="Dismiss password reminder" onClick={() => setNudgeVisible(false)} className="rounded px-2 font-semibold">Dismiss</button></div>}
    <section className="mt-5 rounded-2xl border border-border bg-white p-5 sm:p-6">
      <h2 className="text-sm font-semibold text-foreground">Your name</h2><p className="mt-1 text-sm text-muted">Used for your greeting and account display.</p>
      <form onSubmit={(event) => void saveName(event)} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"><div className="flex-1"><label htmlFor="full-name" className="block text-sm font-medium">Name</label><input id="full-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={100} className="mt-1 min-h-11 w-full rounded-xl border border-border px-3" /></div><button disabled={busy} className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-white disabled:opacity-60">Save name</button></form>
      {nameMessage && <p role="status" className="mt-3 text-sm text-green-700">{nameMessage}</p>}{nameError && <p role="alert" className="mt-3 text-sm text-red-700">{nameError}</p>}
    </section>
    <section id="change-password" className="mt-5 rounded-2xl border border-border bg-white p-5 sm:p-6">
      <h2 className="text-sm font-semibold text-foreground">Change password</h2><p className="mt-1 text-sm text-muted">Use a password only you know.</p>
      <form onSubmit={(event) => void changePassword(event)} className="mt-4 space-y-4">{passwordField("current-password", "Current password", current, setCurrent)}{passwordField("new-password", "New password", next, setNext)}<p className="-mt-2 text-xs text-muted">{passwordStrengthHint(next)}</p>{passwordField("confirm-password", "Confirm new password", confirmation, setConfirmation)}<button disabled={busy} className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-white disabled:opacity-60">{busy ? "Saving…" : "Change password"}</button></form>
      {passwordSuccess && <p role="status" className="mt-3 rounded-lg bg-green-50 p-3 text-sm font-medium text-green-800">Password changed. Other devices have been signed out.</p>}{passwordMessage && <p role="status" className="mt-3 text-sm">{passwordMessage}</p>}{passwordError && <p role="alert" className="mt-3 text-sm text-red-700">{passwordError}</p>}
    </section>
  </>;
}
