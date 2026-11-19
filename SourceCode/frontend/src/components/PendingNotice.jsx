// Pending-action notifications, same look as the R&D dashboard:
// a red count bubble for tabs and an amber alert bar above the stats.

// How often dashboards refresh their counts on their own (ms)
export const REFRESH_MS = 60000;

// Red count bubble
export const CountBadge = ({ count }) =>
  count > 0 ? (
    <span className="ml-2 inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-xs font-bold animate-pulse">
      {count > 99 ? "99+" : count}
    </span>
  ) : null;

// "You have N pending ..." bar. `label` is the singular item name,
// e.g. "recruitment request"; clicking it opens the matching list.
export function PendingAlert({ count, title = "pending approval", label, onClick }) {
  if (!(count > 0)) return null;

  return (
    <div className="mb-6 p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 flex flex-wrap items-center gap-x-6 gap-y-2">
      <span className="font-semibold">
        ⚠ You have {count} {title}
        {count > 1 ? "s" : ""}:
      </span>

      <button
        onClick={onClick}
        className="underline font-medium hover:text-amber-700"
      >
        {count} {label}
        {count > 1 ? "s" : ""}
      </button>
    </div>
  );
}
