import { useEffect, useState } from "react";
import { axiosInstance } from "../../config/api";
import DecisionModal from "../../components/DecisionModel";
import {
  formatAmount,
  RELEASE_STATUS,
  signReleaseDecision,
} from "../../utils/fundRelease";
import ListFilterBar from "../../components/ListFilterBar";
import { matchesSearch } from "../../utils/listFilter";

// R&D desk for fund release requests: the PI asks to give back the booking
// of an approved advertisement; R&D approves (booking released to the head)
// or rejects, with its own signature.

const ACTIONS = {
  APPROVE: { action: "APPROVE", label: "Approve Release", type: "approve" },
  REJECT: { action: "REJECT", label: "Reject", type: "reject" },
};

const SIGNATURE_TEXT = {
  valid: { text: "Verified", color: "text-green-700" },
  invalid: { text: "Verification failed", color: "text-red-600" },
  unverifiable: { text: "Cannot be verified", color: "text-amber-700" },
};

const SignatureLine = ({ label, status }) => {
  if (!status) return null;
  const s = SIGNATURE_TEXT[status] || SIGNATURE_TEXT.unverifiable;
  return (
    <p className={s.color}>
      <span className="font-semibold">{label}:</span> {s.text}
    </p>
  );
};

// refreshKey: bumped by the dashboard's Refresh button to reload the list
export default function RndFundReleaseList({ onDecision, refreshKey = 0 }) {
  const [releases, setReleases] = useState([]);
  // PENDING | APPROVED | REJECTED | ALL
  const [filter, setFilter] = useState("PENDING");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [decision, setDecision] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const fetchReleases = async () => {
    try {
      setLoading(true);
      const res = await axiosInstance.get("/api/fund-release");
      setReleases(res.data.releases || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReleases();
  }, [refreshKey]);

  const submitDecision = async ({ privateKeyFile, reason }) => {
    const { release, action } = decision;

    try {
      setSubmitting(true);

      const { payload, signature } = await signReleaseDecision({
        privateKeyFile,
        release,
        action: action.action,
        remarks: reason,
      });

      const res = await axiosInstance.put(
        `/api/fund-release/${release._id}/decision`,
        { action: action.action, payload, signature },
      );

      alert(res.data.message);
      setDecision(null);
      fetchReleases();
      onDecision?.();
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || "Decision failed");
    } finally {
      setSubmitting(false);
    }
  };

  const countOf = (status) => releases.filter((r) => r.status === status).length;
  const pendingCount = countOf("PENDING");

  const byFilter =
    filter === "ALL" ? releases : releases.filter((r) => r.status === filter);

  const list = byFilter.filter((r) => {
    const p = r.piPayload || {};
    return matchesSearch(search, [
      p.projectCode,
      p.projectTitle,
      p.fundHead,
      p.reason,
      p.amount,
      r.piName,
      r.piEmail,
      r.rndBy,
      RELEASE_STATUS[r.status]?.text,
    ]);
  });

  return (
    <div>
      <ListFilterBar
        filters={[
          { key: "PENDING", label: "Awaiting Decision", count: pendingCount, badge: pendingCount },
          { key: "APPROVED", label: "Released", count: countOf("APPROVED") },
          { key: "REJECTED", label: "Rejected", count: countOf("REJECTED") },
          { key: "ALL", label: "All", count: releases.length },
        ]}
        filter={filter}
        onFilter={setFilter}
        search={search}
        onSearch={setSearch}
        placeholder="Search by project code, PI, fund head, reason or amount"
        shown={list.length}
        total={byFilter.length}
      />

      {loading && <p className="text-gray-600">Loading...</p>}

      {!loading && list.length === 0 && (
        <div className="bg-white rounded-xl p-10 text-center shadow">
          <p className="text-gray-500">
            {byFilter.length > 0
              ? "No results match your search/filter."
              : filter === "PENDING"
                ? "No fund release requests awaiting decision."
                : "No fund release requests here."}
          </p>
        </div>
      )}

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
        {list.map((release) => {
          const p = release.piPayload || {};
          const funds = release.projectFunds;
          const sanctioned = Number(funds?.divisionHeads?.[p.fundHead]) || 0;
          const booked = Number(funds?.blockedFunds?.[p.fundHead]) || 0;
          const utilised = Number(funds?.utilisedFunds?.[p.fundHead]) || 0;
          const available = sanctioned - booked - utilised;
          const isPending = release.status === "PENDING";
          const piVerified = release.verification?.pi === "valid";
          const status = RELEASE_STATUS[release.status];

          return (
            <div key={release._id} className="bg-white rounded-2xl shadow p-6 hover:shadow-lg transition">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-gray-800">{p.projectCode}</h2>
                  <p className="text-sm text-gray-500 mt-1">
                    {release.piName} · {new Date(release.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap ${status?.color}`}>
                  {status?.text}
                </span>
              </div>

              <div className="mt-4 space-y-1.5 text-sm">
                <p>
                  <span className="font-semibold">Fund Head:</span> {p.fundHead}
                </p>
                <p>
                  <span className="font-semibold">Release Amount:</span>{" "}
                  <span className="font-semibold text-green-700">{formatAmount(p.amount)}</span>
                </p>
                <p>
                  <span className="font-semibold">Reason:</span> {p.reason}
                </p>

                {funds && (
                  <div className="mt-3 rounded-lg border overflow-hidden">
                    <table className="w-full text-xs">
                      <tbody>
                        {[
                          ["Sanctioned", sanctioned, ""],
                          ["Booked", booked, "text-orange-600"],
                          ["Utilised", utilised, "text-purple-700"],
                          ["Available now", available, available < 0 ? "text-red-600" : "text-green-700"],
                          ...(isPending
                            ? [["Available after release", available + Number(p.amount || 0), "text-green-700 font-semibold"]]
                            : []),
                        ].map(([label, value, color]) => (
                          <tr key={label} className="border-t first:border-t-0">
                            <th className="text-left font-medium text-gray-500 px-3 py-1.5">{label}</th>
                            <td className={`text-right px-3 py-1.5 ${color}`}>{formatAmount(value)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="pt-2">
                  <SignatureLine label="PI Signature" status={release.verification?.pi} />
                  <SignatureLine label="R&D Signature" status={release.verification?.rnd} />
                </div>

                {!isPending && (
                  <p className="text-gray-600">
                    <span className="font-semibold">Decided by:</span> {release.rndBy}
                    {release.rndPayload?.remarks && ` — ${release.rndPayload.remarks}`}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-4 mt-4 text-sm">
                {[
                  ["Advertisement", release.advertisementPath],
                  ["Approval Letter", release.approvalLetterPath],
                ]
                  .filter(([, url]) => url)
                  .map(([label, url]) => (
                    <a key={label} href={url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                      {label}
                    </a>
                  ))}
              </div>

              {isPending && (
                <div className="flex gap-3 mt-6">
                  {Object.values(ACTIONS).map((action) => {
                    // Cannot release on a PI signature that does not verify
                    const disabled = action.action === "APPROVE" && !piVerified;

                    return (
                      <button
                        key={action.action}
                        disabled={disabled}
                        onClick={() => setDecision({ release, action })}
                        className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium text-white transition ${
                          disabled
                            ? "bg-gray-300 cursor-not-allowed"
                            : action.type === "approve"
                              ? "bg-green-600 hover:bg-green-700"
                              : "bg-red-600 hover:bg-red-700"
                        }`}
                      >
                        {action.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <DecisionModal
        open={Boolean(decision)}
        type={decision?.action.type}
        title={decision?.action.label}
        description={
          decision?.action.action === "APPROVE"
            ? `${formatAmount(decision?.release.piPayload?.amount)} will be released back to "${decision?.release.piPayload?.fundHead}" on ${decision?.release.piPayload?.projectCode}.`
            : "The booking stays in place and the PI sees your remarks."
        }
        confirmLabel={decision?.action.label}
        showReason
        reasonLabel="Remarks"
        requireReason={decision?.action.action === "REJECT"}
        submitting={submitting}
        onClose={() => setDecision(null)}
        onConfirm={submitDecision}
      />
    </div>
  );
}
