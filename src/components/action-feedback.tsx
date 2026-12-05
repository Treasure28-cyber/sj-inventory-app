"use client";

import { useEffect, useRef } from "react";
import { AlertCircle, CheckCircle2, Clock3, X } from "lucide-react";

export type FeedbackKind = "success" | "offline" | "error";

export function ActionFeedback({
  kind,
  message,
  details,
  fieldId,
  actionLabel,
  onAction,
  onDismiss,
}: {
  kind: FeedbackKind;
  message: string;
  details?: string;
  fieldId?: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss: () => void;
}) {
  const dismissRef = useRef(onDismiss);
  useEffect(() => { dismissRef.current = onDismiss; }, [onDismiss]);
  useEffect(() => {
    if (kind === "success" || kind === "offline") {
      const timer = window.setTimeout(() => dismissRef.current(), 5000);
      return () => window.clearTimeout(timer);
    }
  }, [kind, message]);

  useEffect(() => {
    if (!fieldId) return;
    const field = document.getElementById(fieldId);
    if (!field) return;
    field.scrollIntoView({ behavior: "smooth", block: "center" });
    field.focus({ preventScroll: true });
  }, [fieldId, message]);

  const styles = kind === "success"
    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
    : kind === "offline"
      ? "border-blue-900 bg-blue-950 text-white"
      : "border-red-200 bg-red-50 text-red-800";
  const Icon = kind === "success" ? CheckCircle2 : kind === "offline" ? Clock3 : AlertCircle;

  return <div role={kind === "error" ? "alert" : "status"} aria-live={kind === "error" ? "assertive" : "polite"}
    className={`z-50 flex items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-lg sm:shadow-none ${styles} ${kind === "error" ? "" : "fixed bottom-4 left-4 right-4 sm:static sm:w-fit sm:max-w-full"}`}>
    <Icon aria-hidden="true" size={18} className="mt-0.5 shrink-0" />
    <div className="min-w-0 flex-1">
      <p>{message}</p>
      {details && <details className="mt-1 text-xs opacity-90"><summary className="w-fit cursor-pointer font-semibold">Details</summary><pre className="mt-1 whitespace-pre-wrap break-all font-mono">{details}</pre></details>}
      {actionLabel && onAction && <button type="button" onClick={onAction} className="mt-2 min-h-9 rounded-lg border border-current px-3 text-xs font-semibold">{actionLabel}</button>}
    </div>
    <button type="button" onClick={onDismiss} aria-label="Dismiss message" className="flex size-7 shrink-0 items-center justify-center rounded-md opacity-80 hover:bg-black/5 hover:opacity-100"><X aria-hidden="true" size={16} /></button>
  </div>;
}
