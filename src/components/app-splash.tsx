"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

export function AppSplash() {
  const [leaving, setLeaving] = useState(false);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    let fadeTimeout: number | undefined;
    const dismiss = () => {
      setLeaving(true);
      fadeTimeout = window.setTimeout(() => setVisible(false), 200);
    };

    if (document.readyState === "complete") dismiss();
    else window.addEventListener("load", dismiss, { once: true });

    return () => {
      window.removeEventListener("load", dismiss);
      if (fadeTimeout !== undefined) window.clearTimeout(fadeTimeout);
    };
  }, []);

  if (!visible) return null;

  return (
    <div
      className={`app-splash${leaving ? " app-splash--leaving" : ""}`}
      role="status"
      aria-live="polite"
      aria-label="Loading SJ Inventory"
    >
      <div className="app-splash__tile">
        <Image className="app-splash__logo" src="/brand/sj-logo-480.png?v=3" alt="" width={480} height={340} priority unoptimized />
      </div>
    </div>
  );
}
