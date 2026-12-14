import Link from "next/link";
import Image from "next/image";
import { DispatchPage } from "@/components/dispatch-page";
import { ReceivePage } from "@/components/receive-page";
import { WorkspacePage } from "@/components/workspace-page";
import { UploadStatus } from "@/components/upload-status";
import { CloseDayPage } from "@/components/close-day-page";
import { createClient } from "@/lib/supabase/server";
import { displayNameFromMetadata, initialsFromName } from "@/lib/account-profile";
import { ArrowLeftRight, Boxes, ClipboardList, LayoutDashboard, Package, Plus, Settings, Truck } from "lucide-react";

const navigation = [
  { label: "Home", href: "/", icon: LayoutDashboard },
  { label: "Dispatch", href: "/record", icon: ArrowLeftRight },
  { label: "Stock", href: "/stock", icon: Boxes },
  { label: "History", href: "/history", icon: ClipboardList },
  { label: "Reports", href: "/reports", icon: Package },
];

function NavLinks({ section, mobile = false, labels }: { section: string; mobile?: boolean; labels?: string[] }) {
  const links = labels ? navigation.filter(({ label }) => labels.includes(label)) : navigation;
  return links.map(({ label, href, icon: Icon }) => {
    const active = section === label;
    return <Link key={label} href={href} aria-current={active ? "page" : undefined} className={`flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${mobile ? `min-h-14 flex-1 flex-col justify-center gap-1 px-1 text-[11px] ${active ? "text-primary" : "text-muted hover:text-foreground"}` : `${active ? "bg-surface text-primary-dark" : "text-muted hover:bg-surface hover:text-foreground"}`}`}>
      <Icon size={mobile ? 20 : 19} strokeWidth={active ? 2.2 : 1.8} aria-hidden="true" /><span>{label}</span>
    </Link>;
  });
}

export async function AppShell({ section = "Home" }: { section?: string }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const accountName = displayNameFromMetadata(user?.user_metadata, user?.email);
  const accountInitials = initialsFromName(accountName);
  return <div className="min-h-screen bg-[#f8fbff]">
    <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 flex-col border-r border-border bg-white px-5 py-6 lg:flex">
      <Link href="/" className="flex min-h-10 items-center gap-3 px-2" aria-label="SJ Inventory home">
        <Image src="/brand/sj-logo-240.png?v=2" width={48} height={32} alt="SJ Logistics" unoptimized className="h-8 w-12 shrink-0 object-contain" />
        <span className="text-xs font-semibold tracking-tight text-foreground">Inventory</span>
      </Link>
      <p className="mb-3 mt-10 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">Business</p>
      <nav className="flex flex-col gap-1" aria-label="Main navigation"><NavLinks section={section} /></nav>
      <div className="mt-auto rounded-2xl border border-border bg-surface p-4"><div className="flex items-center gap-2 text-sm font-semibold text-primary-dark"><Truck size={17} /> Daily operations</div><p className="mt-2 text-xs leading-5 text-muted">Keep each client’s stock movement in one place.</p></div>
      <Link href="/settings" aria-label="Account settings" className="mt-4 flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm text-muted hover:bg-surface hover:text-foreground">
        <span className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white">{accountInitials}</span><span className="flex-1"><span className="block font-semibold text-foreground">{accountName}</span><span className="block text-xs">Account settings</span></span><Settings size={16} />
      </Link>
    </aside>

    <div className="lg:pl-64">
      <header className="sticky top-0 z-10 flex h-[68px] items-center justify-between border-b border-border bg-white/95 px-4 backdrop-blur sm:px-7 lg:px-10">
        <div className="flex items-center gap-3 lg:hidden"><Image src="/brand/sj-logo-240.png?v=2" width={48} height={32} alt="SJ Logistics" unoptimized className="h-8 w-12 shrink-0 object-contain" /><span className="text-sm font-semibold tracking-tight">Inventory</span></div>
        <div className="hidden items-center gap-2 text-sm text-muted lg:flex"><span>Home</span><span className="text-slate-300">/</span><span className="font-medium text-foreground">{section}</span></div>
        <div className="ml-auto flex items-center gap-3"><UploadStatus /><Link href="/settings" aria-label={`Account settings for ${accountName}`} className="flex size-9 items-center justify-center rounded-full bg-blue-100 text-xs font-semibold text-primary-dark lg:hidden">{accountInitials}</Link></div>
      </header>
      <main className="mx-auto w-full max-w-[1440px] px-4 pb-28 pt-7 sm:px-7 sm:pt-9 lg:px-10 lg:pb-12">
        {section === "Close day" ? <CloseDayPage /> : section === "Home" ? <WorkspacePage section="Home" /> : section === "Dispatch" ? <DispatchPage /> : section === "Receive" ? <ReceivePage /> : section === "Stock" ? <WorkspacePage section="Stock" /> : section === "History" ? <WorkspacePage section="History" /> : <WorkspacePage section="Reports" />}
      </main>
    </div>
    <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-white px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1 lg:hidden">
      <div className="relative grid h-[68px] grid-cols-5 items-end before:absolute before:left-1/2 before:top-[-20px] before:z-0 before:h-8 before:w-24 before:-translate-x-1/2 before:rounded-t-full before:border-x before:border-t before:border-border before:bg-white before:content-['']">
        <NavLinks section={section} mobile labels={["Home", "Stock"]} />
        <Link href="/record" aria-label="Open Dispatch" aria-current={section === "Dispatch" ? "page" : undefined} className="relative z-10 -translate-y-2 flex flex-col items-center gap-1 text-[11px] font-semibold text-primary">
          <span className="flex size-14 items-center justify-center rounded-full bg-primary text-white shadow-[0_5px_14px_rgba(37,99,235,0.35)]"><Plus size={26} strokeWidth={2.5} /></span>
          <span>Dispatch</span>
        </Link>
        <NavLinks section={section} mobile labels={["History", "Reports"]} />
      </div>
    </nav>
  </div>;
}

