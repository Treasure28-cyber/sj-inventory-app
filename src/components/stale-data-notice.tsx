export function StaleDataNotice({ onRetry }: { onRetry: () => void }) {
  return <div data-testid="stale-data-notice" role="status" aria-live="polite" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
    <p>Showing the last loaded data. Couldn&apos;t refresh.</p>
    <button type="button" onClick={onRetry} className="min-h-9 rounded-lg border border-current px-3 text-xs font-semibold">Try again</button>
  </div>;
}
