// Read-only view of the money blocked after the offer letters and how R&D
// has settled it (deducted for candidates / returned to the PI).
// `position` is offer.fundPosition from the server (backend/utils/offerFunds.js).

const formatAmount = (value) => `₹${Number(value || 0).toLocaleString("en-IN")}`;

export default function OfferFundSummary({ position, note }) {
  if (!position) return null;

  const { held, deducted, refunded = 0, returned, remaining, closed } = position;

  const cells = [
    ["Blocked at offer letters", held, "text-gray-800"],
    ["Deducted (used by candidates)", deducted, "text-purple-700"],
    ["Returned to PI", returned, "text-green-700"],
    ["Still blocked", remaining, remaining > 0 ? "text-orange-600" : "text-gray-800"],
    // candidates who left early: unused part of their deduction given back
    ...(refunded > 0 ? [["Refunded (left early)", refunded, "text-green-700"]] : []),
  ];

  return (
    <div
      className={`mt-4 rounded-xl border p-4 text-sm ${
        closed ? "border-green-200 bg-green-50" : "border-amber-200 bg-amber-50"
      }`}
    >
      <p className={`font-semibold ${closed ? "text-green-800" : "text-amber-900"}`}>
        {closed ? "✓ Fund fully settled by R&D" : "Fund settlement by R&D in progress"}
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
        {cells.map(([label, value, color]) => (
          <div key={label} className="rounded-lg bg-white/70 p-2">
            <p className="text-xs text-gray-500">{label}</p>
            <p className={`font-semibold ${color}`}>{formatAmount(value)}</p>
          </div>
        ))}
      </div>

      {note && !closed && <p className="mt-2 text-xs text-gray-600">{note}</p>}
    </div>
  );
}
