"use client";

import { useEffect, useMemo, useRef } from "react";
import { usePathname } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { redirectToSignIn, requireActiveSession } from "@/lib/auth-session";

export function SessionMonitor() {
  const supabase = useMemo(() => createClient(), []);
  const pathname = usePathname();
  const checking = useRef(false);

  useEffect(() => {
    if (pathname === "/login") return;
    const checkSession = async () => {
      if (checking.current || !navigator.onLine) return;
      checking.current = true;
      try {
        await requireActiveSession(supabase);
      } catch (error) {
        redirectToSignIn(error);
      } finally {
        checking.current = false;
      }
    };
    const onVisibilityChange = () => { if (document.visibilityState === "visible") void checkSession(); };
    window.addEventListener("focus", checkSession);
    window.addEventListener("pageshow", checkSession);
    document.addEventListener("visibilitychange", onVisibilityChange);
    void checkSession();
    return () => {
      window.removeEventListener("focus", checkSession);
      window.removeEventListener("pageshow", checkSession);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [pathname, supabase]);

  return null;
}
