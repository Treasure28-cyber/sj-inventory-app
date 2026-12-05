"use client";

import dynamic from "next/dynamic";

const WorkspaceViews = dynamic(() => import("@/components/workspace-views").then((module) => module.WorkspaceViews), {
  ssr: false,
  loading: () => <div role="status" aria-busy="true" className="mx-auto max-w-5xl animate-pulse rounded-2xl border border-border bg-white p-7 text-sm text-muted">Loading your stock…</div>,
});

export function WorkspacePage({ section }: { section: "Home" | "Stock" | "History" | "Reports" }) {
  return <WorkspaceViews section={section} />;
}
