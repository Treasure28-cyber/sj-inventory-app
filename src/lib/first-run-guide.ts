export const GUIDE_SEEN_KEY = "sj-guide-seen";

export type GuideCloseReason = "skip" | "start" | "escape" | "priority-content";

export function shouldMarkGuideSeen(reason: GuideCloseReason) {
  return reason === "skip" || reason === "start" || reason === "escape";
}

export function shouldShowGuide(metadata: Record<string, unknown> | null | undefined, localSeen: string | null) {
  return metadata?.guide_seen !== true && localSeen !== "1";
}
