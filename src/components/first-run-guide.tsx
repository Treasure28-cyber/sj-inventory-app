"use client";

import Image from "next/image";
import { usePathname } from "next/navigation";
import { ArrowDownToLine, ArrowLeftRight, LayoutDashboard } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { FIRST_RUN_GUIDE_CARDS } from "@/lib/first-run-guide-copy";
import { GUIDE_SEEN_KEY, shouldMarkGuideSeen, shouldShowGuide, type GuideCloseReason } from "@/lib/first-run-guide";

const icons = [ArrowDownToLine, ArrowLeftRight, LayoutDashboard];

export function FirstRunGuide() {
  const pathname = usePathname();
  const supabase = useMemo(() => createClient(), []);
  const [card, setCard] = useState(0);
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const userId = useRef<string | null>(null);

  const closeGuide = useCallback(async (reason: GuideCloseReason) => {
    if (shouldMarkGuideSeen(reason)) {
      try { localStorage.setItem(userId.current ? `${GUIDE_SEEN_KEY}:${userId.current}` : GUIDE_SEEN_KEY, "1"); } catch { /* Continue even if browser storage is unavailable. */ }
    }
    setOpen(false);
    if (!shouldMarkGuideSeen(reason)) return;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) await supabase.auth.updateUser({ data: { guide_seen: true } });
    } catch { /* Local marker prevents repeat prompts while offline or metadata is pending. */ }
  }, [supabase]);

  const show = useCallback(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCard(0); setOpen(true);
  }, []);

  useEffect(() => {
    if (pathname === "/login" || pathname === "/offline" || pathname === "/set-password") return;
    let active = true;
    void supabase.auth.getUser().then(({ data: { user } }) => {
      if (!active || !user) return;
      userId.current = user.id;
      let localSeen: string | null = null;
      try { localSeen = localStorage.getItem(`${GUIDE_SEEN_KEY}:${user.id}`); } catch { /* Metadata remains the fallback. */ }
      if (shouldShowGuide(user.user_metadata, localSeen)) show();
    }).catch(() => {});
    return () => { active = false; };
  }, [pathname, show, supabase]);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    panel?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); void closeGuide("escape"); return; }
      if (event.key !== "Tab" || !panel) return;
      const focusable = [...panel.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], [tabindex="0"]')];
      const first = focusable[0]; const last = focusable.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panel)) { event.preventDefault(); first?.focus(); }
    };
    const keepFocusInside = (event: FocusEvent) => {
      if (panel && event.target instanceof Node && !panel.contains(event.target)) panel.focus();
    };
    document.addEventListener("keydown", keydown);
    document.addEventListener("focusin", keepFocusInside);
    return () => {
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("focusin", keepFocusInside);
      previousFocus.current?.focus();
    };
  }, [closeGuide, open]);

  useEffect(() => {
    if (!open) return;
    const dismissForPriorityContent = () => {
      const signOutPrompt = [...document.querySelectorAll<HTMLElement>("p")].some((node) => node.textContent?.includes("Sign out of this device?"));
      if (document.querySelector('[role="alert"]') || signOutPrompt) void closeGuide("priority-content");
    };
    const observer = new MutationObserver(dismissForPriorityContent);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    dismissForPriorityContent();
    return () => observer.disconnect();
  }, [closeGuide, open]);

  useEffect(() => {
    const handler = () => show();
    window.addEventListener("sj:show-first-run-guide", handler);
    return () => window.removeEventListener("sj:show-first-run-guide", handler);
  }, [show]);

  if (!open || pathname === "/login" || pathname === "/offline" || pathname === "/set-password") return null;
  const current = FIRST_RUN_GUIDE_CARDS[card];
  const Icon = icons[card];
  return <div className="fixed inset-0 z-[100] flex items-end justify-center bg-[rgba(15,23,42,.45)] px-0 sm:items-center sm:px-5">
    <section ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="guide-title" aria-describedby="guide-copy guide-progress" aria-label={`Step ${card + 1} of 3: ${current.title}`} className="flex h-[min(560px,100dvh)] w-full flex-col overflow-y-auto rounded-t-[24px] bg-white p-6 shadow-2xl focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#2563EB] focus-visible:outline-offset-[-3px] sm:h-[560px] sm:w-[480px] sm:rounded-[20px]">
      <div className="flex min-h-7 items-center justify-between"><Image src="/brand/sj-logo-480.png" width={120} height={48} alt="SJ Logistics" unoptimized className="h-7 w-[90px] object-contain object-left" /><button type="button" onClick={() => void closeGuide("skip")} className="min-h-11 min-w-11 rounded-lg px-2 text-sm font-medium text-slate-600 underline underline-offset-2 hover:bg-blue-50 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#2563EB]">Skip</button></div>
      <div className="mt-5 flex size-12 shrink-0 items-center justify-center rounded-xl bg-[#EFF6FF] text-primary"><Icon size={26} strokeWidth={2} aria-hidden="true" /></div>
      <h2 id="guide-title" className="mt-4 text-[22px] font-semibold leading-7 text-foreground">{current.title}</h2>
      <p className="mt-3 w-fit max-w-full rounded-2xl bg-[#EFF6FF] px-3 py-1 text-[13px] font-semibold leading-5 text-[#1E40AF]">{current.location}</p>
      <div id="guide-copy" className="mt-4 space-y-3 text-[15px] leading-[22px] text-[#334155]">
        <p>{current.paragraphs[0]}</p>
        <p>{current.paragraphs[1]}</p>
      </div>
      <div className="mt-auto pt-4">
        <div id="guide-progress" aria-live="polite" aria-atomic="true" className="mb-4 flex items-center justify-center gap-2 text-sm text-slate-600"><span className="sr-only">Step {card + 1} of 3</span>{FIRST_RUN_GUIDE_CARDS.map((item, index) => <span key={item.title} aria-hidden="true" className={`${index === card ? "h-2 w-6 bg-[#2563EB]" : "size-2 bg-[#BFDBFE]"} rounded-full transition-all`} />)}</div>
        <div className="flex gap-3">{card > 0 && <button type="button" onClick={() => setCard((value) => value - 1)} className="min-h-12 flex-1 rounded-xl border border-[#2563EB] px-4 text-sm font-semibold text-[#1E40AF] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#2563EB]">Back</button>}{card < 2 ? <button type="button" onClick={() => setCard((value) => value + 1)} className="min-h-12 flex-1 rounded-xl bg-[#2563EB] px-4 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#2563EB]">Next</button> : <button type="button" onClick={() => void closeGuide("start")} className="min-h-12 flex-1 rounded-xl bg-[#2563EB] px-4 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-[#2563EB]">Start using SJ Inventory</button>}</div>
      </div>
    </section>
  </div>;
}

export function ShowGuideAgainButton() {
  return <button type="button" onClick={() => window.dispatchEvent(new Event("sj:show-first-run-guide"))} className="min-h-12 rounded-xl border border-primary px-4 text-sm font-semibold text-primary hover:bg-blue-50">Show the guide again</button>;
}
