"use client";

import dynamic from "next/dynamic";

const RecordForm = dynamic(() => import("@/components/record-form").then((module) => module.RecordForm), {
  ssr: false,
  loading: () => <div className="mx-auto max-w-4xl animate-pulse rounded-2xl border border-border bg-white p-7 text-sm text-muted">Loading record form…</div>,
});

export function RecordPage() {
  return <RecordForm fixedType="in" />;
}
