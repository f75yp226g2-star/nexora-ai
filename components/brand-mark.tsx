"use client";

import { createContext, useContext, useState } from "react";
import { SPARKLE_MAIN, SPARKLE_SMALL } from "./icons";

/** Assistant icon URL from the server (admin upload or public/assets file); null → built-in emblem. */
export const BrandContext = createContext<{ assistantIcon: string | null }>({ assistantIcon: null });

/** Built-in assistant emblem: theme-coloured sparkle on a soft tinted disc. Animates while the assistant is working. */
export function Emblem({ size = 28, active = false }: { size?: number; active?: boolean }) {
  return (
    <span className="assistant-emblem inline-flex shrink-0 items-center justify-center rounded-full" style={{ width: size, height: size }} aria-hidden>
      <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 24 24" className={active ? "emblem-active" : undefined}>
        <path d={SPARKLE_MAIN} fill="var(--accent)" />
        <path d={SPARKLE_SMALL} fill="var(--accent-2)" />
      </svg>
    </span>
  );
}

/** Assistant avatar (new-chat screen, admin preview). Uses the custom icon when set; falls back to the emblem if it fails to load. */
export function AssistantAvatar({ size = 28, active = false }: { size?: number; active?: boolean }) {
  const { assistantIcon } = useContext(BrandContext);
  const [failed, setFailed] = useState(false);
  if (assistantIcon && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={assistantIcon} alt="" width={size} height={size} onError={() => setFailed(true)}
        className={`shrink-0 rounded-full object-cover ${active ? "animate-pulse" : ""}`} style={{ width: size, height: size }} />
    );
  }
  return <Emblem size={size} active={active} />;
}
