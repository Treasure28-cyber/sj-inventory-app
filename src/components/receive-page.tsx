"use client";

import Link from "next/link";
import { ArrowLeft, ArrowDownToLine } from "lucide-react";
import { RecordForm } from "@/components/record-form";

export function ReceivePage() {
  return <div className="mx-auto max-w-4xl">
    <Link href="/stock" className="inline-flex min-h-12 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-primary hover:bg-surface"><ArrowLeft size={18} /> Back to Stock</Link>
    <div className="mt-3 flex items-center gap-3"><span className="flex size-12 items-center justify-center rounded-2xl bg-primary text-white"><ArrowDownToLine size={23} /></span><div><p className="text-sm font-medium text-primary">Receive goods</p><h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-[30px]">Record Stock In</h1></div></div>
    <p className="mt-2 text-sm text-muted">Record goods a client has brought into the warehouse.</p>
    <div className="mt-5"><RecordForm fixedType="in" /></div>
  </div>;
}
