// Fund details of a recruitment request, same as the R&D fund check card:
// how the requested amount is made up (per position) and the fund position
// of every head of the project. Used on the DRRD, Dean and Media Cell cards.
// Needs recruitment.signedPayload and recruitment.projectFunds (from the API).

const formatAmount = (value) => `₹${Number(value || 0).toLocaleString()}`;

// Duration in months, same rule as the form and the server: from the
// number + unit fields, or from older free-text durations ("12 Months")
const getDurationInMonths = (position) => {
  const value = Number(position?.durationValue);
  const unit = String(position?.durationUnit || "").toLowerCase();

  if (value > 0 && unit) {
    if (unit.startsWith("day")) return value / 30;
    if (unit.startsWith("month")) return value;
    if (unit.startsWith("year")) return value * 12;
    return 0;
  }

  const text = String(position?.duration || "").toLowerCase();
  const legacyValue = parseFloat(text) || 0;

  if (text.includes("day")) return legacyValue / 30;
  if (text.includes("month")) return legacyValue;
  if (text.includes("year")) return legacyValue * 12;

  return 0;
};

// "2.9666" -> "2.97", "6" -> "6"
const formatMonths = (months) => Number(months.toFixed(2)).toLocaleString();

const FUND_ROWS = [
  { key: "total", label: "Fund Available", color: "" },
  { key: "blocked", label: "Fund Booked", color: "text-orange-600" },
  { key: "utilised", label: "Fund Utilised", color: "text-purple-700" },
  { key: "available", label: "Closing Balance" },
];

export default function RecruitmentFundDetails({ recruitment }) {
  const form = recruitment.signedPayload || {};
  const funds = recruitment.projectFunds;

  // One line per position: salary x staff x months = amount
  const positions = (form.positions || []).map((p) => {
    const salary = Number(p.salaryEnd) || 0;
    const staff = Number(p.numberOfPosts) || 0;
    const months = getDurationInMonths(p);

    return {
      name: p.positionName || "Position",
      salary,
      staff,
      months,
      amount: Math.round(salary * staff * months),
    };
  });

  // Every head: sanctioned (signed by the PI, never changed) - booked
  // (advertisements) - utilised (offer letters issued)
  const heads = Object.entries(funds?.divisionHeads || {}).map(
    ([head, amount]) => {
      const total = Number(amount) || 0;
      const blocked = Number(funds?.blockedFunds?.[head]) || 0;
      const utilised = Number(funds?.utilisedFunds?.[head]) || 0;

      return { head, total, blocked, utilised, available: total - blocked - utilised };
    },
  );

  // Last column: the whole project (total fund received)
  const totalBlocked = heads.reduce((s, h) => s + h.blocked, 0);
  const totalUtilised = heads.reduce((s, h) => s + h.utilised, 0);
  const columns = [
    ...heads,
    {
      head: "Total Fund Received",
      total: funds?.totalFundReceived || 0,
      blocked: totalBlocked,
      utilised: totalUtilised,
      available: (funds?.totalFundReceived || 0) - totalBlocked - totalUtilised,
      projectTotal: true,
    },
  ];

  return (
    <div className="space-y-2 text-sm">
      {/* How the requested amount is made up */}

      {positions.length > 0 && (
        <div>
          <p className="font-semibold mb-1">Positions:</p>
          <ul className="space-y-1">
            {positions.map((p, index) => (
              <li
                key={`${p.name}-${index}`}
                className="bg-gray-50 rounded-lg px-3 py-2"
              >
                <p className="font-medium text-gray-800">{p.name}</p>
                <p className="text-gray-600">
                  {formatAmount(p.salary)} × {p.staff} staff ×{" "}
                  {formatMonths(p.months)} month{p.months === 1 ? "" : "s"} ={" "}
                  <span className="font-semibold text-gray-800">
                    {formatAmount(p.amount)}
                  </span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Project total + all heads, requested head highlighted */}

      {heads.length > 0 && (
        <div className="pt-2">
          <p className="font-semibold mb-1">All Fund Heads</p>
          <div className="overflow-x-auto rounded-lg border">
            {/* Heads across, amounts down */}
            <table className="w-full text-xs">
              <thead className="bg-gray-50 text-gray-500">
                <tr>
                  <th className="text-left font-medium px-2 py-1.5" />
                  {columns.map((col) => {
                    const requested = col.head === form.fundHead;

                    return (
                      <th
                        key={col.head}
                        className={`text-right font-medium px-2 py-1.5 align-bottom max-w-[7rem] break-words ${
                          col.projectTotal
                            ? "bg-purple-50 text-purple-700 font-semibold"
                            : requested
                              ? "bg-blue-50 text-blue-700 font-semibold"
                              : ""
                        }`}
                      >
                        {/* allow a line break after each "/" so long names
                            like Consumables/Contingency/Travel wrap */}
                        {col.head.replace(/\//g, "/​")}
                        {requested && <span className="block">(requested)</span>}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {FUND_ROWS.map((row) => (
                  <tr key={row.key} className="border-t">
                    <th className="text-left font-medium text-gray-500 px-2 py-1.5 whitespace-nowrap">
                      {row.label}
                    </th>
                    {columns.map((col) => {
                      const requested = col.head === form.fundHead;
                      const color =
                        row.key === "available"
                          ? col.available < 0
                            ? "text-red-600"
                            : "text-green-700"
                          : row.color;

                      return (
                        <td
                          key={col.head}
                          className={`px-2 py-1.5 text-right whitespace-nowrap ${color} ${
                            col.projectTotal
                              ? "bg-purple-50 font-semibold"
                              : requested
                                ? "bg-blue-50 font-semibold"
                                : ""
                          }`}
                        >
                          {formatAmount(col[row.key])}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
