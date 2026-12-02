"use client";

import { useState, type FormEvent } from "react";
import { Boxes, LoaderCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const supabase = createClient();
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (signInError) {
        setError("Those login details didn’t work. Check them and try again.");
        setPending(false);
        return;
      }
      window.location.assign("/");
    } catch {
      setError("Could not connect. Check your connection and try again.");
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f8fbff] px-4 py-10">
      <section className="w-full max-w-md rounded-3xl border border-border bg-white p-7 shadow-[0_12px_45px_rgba(30,64,175,0.08)] sm:p-9">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-primary text-white"><Boxes size={25} /></div>
        <p className="mt-7 text-sm font-semibold text-primary">SJ Inventory</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">Welcome back</h1>
        <p className="mt-2 text-sm leading-6 text-muted">Sign in to manage your logistics inventory.</p>

        <form onSubmit={handleSubmit} className="mt-8 space-y-5">
          <div>
            <label htmlFor="email" className="mb-2 block text-sm font-medium text-foreground">Email address</label>
            <input id="email" name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} className="h-12 w-full rounded-xl border border-border px-4 text-sm outline-none transition focus:border-primary focus:ring-4 focus:ring-blue-100" placeholder="you@company.com" />
          </div>
          <div>
            <label htmlFor="password" className="mb-2 block text-sm font-medium text-foreground">Password</label>
            <input id="password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="h-12 w-full rounded-xl border border-border px-4 text-sm outline-none transition focus:border-primary focus:ring-4 focus:ring-blue-100" placeholder="Enter your password" />
          </div>
          {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-error">{error}</p>}
          <button type="submit" disabled={pending} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-semibold text-white transition hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-70">
            {pending && <LoaderCircle size={17} className="animate-spin" />}{pending ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="mt-6 text-center text-xs text-muted">Need access? Ask your workspace owner.</p>
      </section>
    </main>
  );
}
