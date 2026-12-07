"use client";

import { useEffect, useRef, useState } from "react";

export function PwaRegistration() {
  const [updateReady, setUpdateReady] = useState(false);
  const waitingWorker = useRef<ServiceWorker | null>(null);
  const applyingUpdate = useRef(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    let registration: ServiceWorkerRegistration | undefined;
    const onControllerChange = () => {
      if (applyingUpdate.current) window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    const register = () => {
      void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).then(async (currentRegistration) => {
        registration = currentRegistration;
        const showUpdate = () => {
          waitingWorker.current = registration?.waiting ?? null;
          setUpdateReady(Boolean(waitingWorker.current));
        };
        const onStateChange = () => {
          if (registration?.waiting) showUpdate();
        };
        showUpdate();
        registration.addEventListener("updatefound", () => {
          const installing = registration?.installing;
          installing?.addEventListener("statechange", onStateChange);
          installing?.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) showUpdate();
          });
        });
        await registration.update();
        showUpdate();
      }).catch((error: unknown) => {
        console.error("Could not register the offline app shell.", error);
      });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
    return () => {
      window.removeEventListener("load", register);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  if (!updateReady) return null;
  return <div className="fixed inset-x-3 bottom-3 z-[100] mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border border-blue-200 bg-white px-4 py-3 text-sm text-foreground shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4">
    <span>A new version is available.</span>
    <button type="button" onClick={() => {
      if (!waitingWorker.current) return;
      applyingUpdate.current = true;
      waitingWorker.current.postMessage({ type: "SKIP_WAITING" });
    }} className="min-h-10 shrink-0 rounded-lg bg-primary px-3 text-sm font-semibold text-white hover:bg-primary-dark">Refresh</button>
  </div>;
}
