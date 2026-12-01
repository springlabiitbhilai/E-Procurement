import { useEffect, useState } from "react";
import { axiosInstance } from "../../config/api";
import ListFilterBar from "../../components/ListFilterBar";
import { matchesSearch } from "../../utils/listFilter";
import {
  readPem,
  importPrivateKey,
  signData,
  canonicalPayload,
} from "../../utils/digitalSignature";
import {
  FUND_SETTLEMENT_STAGE,
  DEDUCT_ACTION,
  RETURN_ACTION,
  REFUND_ACTION,
  needsFundSettlement,
} from "../../utils/offerWorkflow";

// ======================================
// R&D: SETTLE THE FUND BLOCKED BY THE OFFER LETTERS (phase 2)
// Two signed tasks per request (rules: backend/utils/offerFunds.js):
//   1. Deduct what a candidate who accepted the offer will use
//      (blocked -> utilised), once per candidate, up to their amount
//   2. Return what nobody needs back to the PI's project head
//      (what is left after phase 2, candidates who did not join, and the
//      difference when a deduction was smaller than the candidate's amount)
//   3. Left early: a deducted candidate resigned before the end, the unused
//      part of their deduction goes back to the PI (utilised -> available)
// ======================================

const formatAmount = (value) => `₹${Number(value || 0).toLocaleString("en-IN")}`;
const formatDate = (value) => (value ? new Date(value).toLocaleDateString("en-GB") : "-");

const CANDIDATE_STATUS = {
  OFFERED: { text: "Offer issued", color: "bg-yellow-100 text-yellow-800" },
  JOINED: { text: "Joined", color: "bg-green-100 text-green-700" },
  NOT_JOINED: { text: "Did not join", color: "bg-red-100 text-red-700" },
};

// Popup to sign one task: amount, remarks, private key
function SettlementModal({ task, submitting, onClose, onConfirm }) {
  const [amount, setAmount] = useState("");
  const [remarks, setRemarks] = useState("");
  const [keyFile, setKeyFile] = useState(null);
  const [error, setError] = useState("");
  const [monthsWorked, setMonthsWorked] = useState("");

  useEffect(() => {
    if (task) {
      setAmount(String(task.defaultAmount));
      setMonthsWorked("");
      setRemarks("");
      setKeyFile(null);
      setError("");
    }
  }, [task]);

  if (!task) return null;

  const submit = () => {
    const value = Number(amount);
    if (!Number.isInteger(value) || value <= 0) return setError("Enter a whole amount greater than 0");
    if (value > task.maxAmount) return setError(`At most ${formatAmount(task.maxAmount)}`);
    if (!keyFile) return setError("Please upload your private key");
    onConfirm({ amount: value, remarks: remarks.trim(), privateKeyFile: keyFile });
  };

  const isReturn = task.action === RETURN_ACTION;
  const helper = task.refundHelper;

  // Left early: refund = deducted - salary x months worked
  const applyMonths = (value) => {
    setMonthsWorked(value);
    setError("");
    const months = Number(value);
    if (!helper || !(months >= 0)) return;
    const used = Math.min(helper.deducted, Math.round(helper.monthlySalary * months));
    setAmount(String(helper.deducted - used));
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex justify-center items-center z-50 p-4">
      <div className="bg-white rounded-2xl p-6 w-full max-w-[480px] shadow-2xl max-h-[90vh] overflow-y-auto">
        <h2 className="text-2xl font-bold mb-2">{task.title}</h2>
        <p className="text-sm text-gray-600 mb-5">{task.description}</p>

        {helper && (
          <div className="mb-4 rounded-xl bg-gray-50 border p-3 text-sm">
            <p className="text-gray-600">
              Deducted {formatAmount(helper.deducted)} · salary{" "}
              {formatAmount(helper.monthlySalary)} / month
            </p>
            <label className="font-semibold block mt-2 mb-1">Months actually worked</label>
            <input
              type="number"
              min="0"
              step="0.5"
              value={monthsWorked}
              onChange={(e) => applyMonths(e.target.value)}
              placeholder="e.g. 1"
              className="w-full border rounded-lg p-2"
            />
            <p className="text-xs text-gray-500 mt-1">
              Fills the refund below: deducted − salary × months worked. You can still change it.
            </p>
          </div>
        )}

        <label className="font-semibold block mb-2">
          {helper ? "Refund to PI (₹) *" : "Amount (₹) *"}
        </label>
        <input
          type="number"
          min="1"
          step="1"
          max={task.maxAmount}
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setError("");
          }}
          className="w-full border rounded-xl p-3"
        />
        <p className="text-xs text-gray-500 mt-1 mb-4">
          Up to {formatAmount(task.maxAmount)}
          {isReturn
            ? " can be returned now"
            : helper
              ? " (what was deducted for this candidate)"
              : " for this candidate"}
        </p>

        <label className="font-semibold block mb-2">Remarks (optional)</label>
        <textarea
          rows={3}
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
          className="w-full border rounded-xl p-3 mb-4"
        />

        <label className="font-semibold block mb-2">Upload Private Key (.pem) *</label>
        <input
          type="file"
          accept=".pem"
          onChange={(e) => {
            setKeyFile(e.target.files[0] || null);
            setError("");
          }}
          className="w-full border rounded-xl p-3 mb-4"
        />

        {error && (
          <p className="mb-4 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <button onClick={onClose} className="border px-5 py-2 rounded-xl">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={submitting}
            className={`px-5 py-2 rounded-xl text-white disabled:opacity-60 ${
              isReturn || helper
                ? "bg-green-600 hover:bg-green-700"
                : "bg-purple-700 hover:bg-purple-800"
            }`}
          >
            {submitting ? "Signing..." : task.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// refreshKey: bumped by the dashboard's Refresh button to reload the list
export default function RndOfferFundSettlement({ onChange, refreshKey = 0 }) {
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const [task, setTask] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const fetchOffers = async () => {
    try {
      setLoading(true);
      const res = await axiosInstance.get("/api/offers");
      setOffers((res.data.offers || []).filter((o) => o.fundPosition));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOffers();
  }, [refreshKey]);

  const openDeduct = (offer, candidate) => {
    const max = Math.min(candidate.amount, offer.fundPosition.remaining);
    setTask({
      offer,
      action: DEDUCT_ACTION,
      candidateIndex: candidate.index,
      title: `Deduct for ${candidate.name}`,
      description: `The amount ${candidate.name} will use is recorded as utilised on ${offer.signedPayload.projectCode} (${offer.signedPayload.fundHead}). Their full amount is ${formatAmount(candidate.amount)}; if you deduct less, the difference can be returned to the PI. This is done once per candidate.`,
      confirmLabel: "Sign & Deduct",
      defaultAmount: max,
      maxAmount: max,
    });
  };

  const openRefund = (offer, candidate) => {
    setTask({
      offer,
      action: REFUND_ACTION,
      candidateIndex: candidate.index,
      title: `${candidate.name} left early`,
      description: `${formatAmount(candidate.deducted)} was deducted for ${candidate.name}. The part they did not use goes back to "${offer.signedPayload.fundHead}" on ${offer.signedPayload.projectCode} and is available to the PI again. This is done once per candidate.`,
      confirmLabel: "Sign & Refund",
      defaultAmount: candidate.deducted,
      maxAmount: candidate.deducted,
      refundHelper: { deducted: candidate.deducted, monthlySalary: candidate.monthlySalary },
    });
  };

  const openReturn = (offer) => {
    const { returnable } = offer.fundPosition;
    setTask({
      offer,
      action: RETURN_ACTION,
      title: "Return Fund to PI",
      description: `The amount goes back to "${offer.signedPayload.fundHead}" on ${offer.signedPayload.projectCode} and is available to the PI again. Money still kept for candidates whose amount is not deducted cannot be returned.`,
      confirmLabel: "Sign & Return",
      defaultAmount: returnable,
      maxAmount: returnable,
    });
  };

  const submitTask = async ({ amount, remarks, privateKeyFile }) => {
    const { offer, action, candidateIndex } = task;
    const isDeduct = action === DEDUCT_ACTION;
    const isRefund = action === REFUND_ACTION;
    const perCandidate = isDeduct || isRefund;
    const route = isDeduct ? "deduct" : isRefund ? "refund" : "return";

    try {
      setSubmitting(true);

      const payload = canonicalPayload({
        offerRequestId: offer._id,
        stage: FUND_SETTLEMENT_STAGE,
        action,
        formHash: offer.formHash,
        amount,
        remarks,
        ...(perCandidate && { candidateIndex }),
        timestamp: new Date().toISOString(),
      });

      const privateKey = await importPrivateKey(await readPem(privateKeyFile));
      const signature = await signData(privateKey, payload);

      const res = await axiosInstance.put(
        `/api/offers/${offer._id}/fund/${route}`,
        {
          amount,
          remarks,
          ...(perCandidate && { candidateIndex }),
          payload,
          signature,
        },
      );

      alert(`✅ ${res.data.message}`);
      setTask(null);
      await fetchOffers();
      onChange?.();
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || err.message || "Action failed");
    } finally {
      setSubmitting(false);
    }
  };

  const STATUS_FILTERS = {
    open: (o) => !o.fundPosition.closed,
    action: (o) => needsFundSettlement(o),
    waiting: (o) => !o.fundPosition.closed && !needsFundSettlement(o),
    settled: (o) => o.fundPosition.closed,
    all: () => true,
  };
  const filterButtons = [
    { key: "open", label: "To Settle" },
    { key: "action", label: "Action Needed" },
    { key: "waiting", label: "Waiting for Candidates" },
    { key: "settled", label: "Settled" },
    { key: "all", label: "All" },
  ].map((f) => ({ ...f, count: offers.filter(STATUS_FILTERS[f.key]).length }));

  const statusOnly = offers.filter(STATUS_FILTERS[filter]);
  const list = statusOnly.filter((o) =>
    matchesSearch(search, [
      o.signedPayload?.projectCode,
      o.signedPayload?.projectTitle,
      o.signedPayload?.piName,
      o.signedPayload?.fundHead,
      o.signedPayload?.position,
      ...(o.fundPosition.candidates || []).flatMap((c) => [c.name, c.position]),
      ...(o.signedPayload?.selectedCandidates || []).flatMap((c) => [c.name, c.position]),
    ]),
  );

  return (
    <div>
      <ListFilterBar
        filters={filterButtons}
        filter={filter}
        onFilter={setFilter}
        search={search}
        onSearch={setSearch}
        placeholder="Search by project code, title, PI, candidate, position or head"
        shown={list.length}
        total={offers.length}
      />

      {loading && <p className="text-gray-600">Loading...</p>}

      {!loading && list.length === 0 && (
        <div className="bg-white rounded-xl p-10 text-center shadow">
          <p className="text-gray-500">
            {filter === "open" && !search.trim()
              ? "No offer letter funds waiting to be settled."
              : "No results match your search/filter."}
          </p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {list.map((offer) => {
          const form = offer.signedPayload || {};
          const p = offer.fundPosition;
          const issuedAt = [...(offer.history || [])]
            .reverse()
            .find((h) => h.action === "OFFERS_ISSUED")?.at;
          const ledger = [...(offer.fundLedger || [])].reverse();
          const actionNeeded = needsFundSettlement(offer);

          return (
            <div key={offer._id} className="bg-white rounded-2xl shadow p-6">
              {/* Header */}
              <div className="flex justify-between items-start gap-3">
                <div>
                  <h2 className="text-xl font-bold text-gray-800">{form.projectTitle}</h2>
                  <p className="text-sm text-gray-500 mt-1">
                    {form.projectCode} · PI: {form.piName} · Offers issued {formatDate(issuedAt)}
                  </p>
                  <p className="text-sm text-gray-600 mt-1">
                    <span className="font-semibold">Fund head:</span> {form.fundHead}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-medium whitespace-nowrap ${
                    p.closed
                      ? "bg-green-100 text-green-700"
                      : actionNeeded
                        ? "bg-red-100 text-red-700"
                        : "bg-yellow-100 text-yellow-800"
                  }`}
                >
                  {p.closed ? "Settled" : actionNeeded ? "Action needed" : "Waiting for candidates"}
                </span>
              </div>

              {/* Money */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-4 text-sm">
                {[
                  ["Blocked at offer letters", p.held, "text-gray-800"],
                  ["Deducted (used)", p.deducted, "text-purple-700"],
                  ["Returned to PI", p.returned, "text-green-700"],
                  ["Refunded (left early)", p.refunded || 0, "text-green-700"],
                  ["Still blocked", p.remaining, "text-orange-600"],
                  ["Kept for candidates", p.committed, "text-gray-700"],
                  ["Can return now", p.returnable, "text-green-700 font-bold"],
                ].map(([label, value, color]) => (
                  <div key={label} className="rounded-lg bg-gray-50 border p-2">
                    <p className="text-xs text-gray-500">{label}</p>
                    <p className={`font-semibold ${color}`}>{formatAmount(value)}</p>
                  </div>
                ))}
              </div>

              {/* Task 1: deduct per candidate */}
              {p.candidates.length > 0 && (
                <div className="mt-5">
                  <p className="font-semibold text-gray-700 mb-2">
                    1. Deduct the amount used by each candidate
                  </p>
                  <div className="overflow-x-auto rounded-lg border">
                    <table className="w-full text-xs">
                      <thead className="bg-gray-50 text-gray-500">
                        <tr>
                          {["Candidate", "Amount", "Status", "Deducted", "Used", ""].map((h) => (
                            <th key={h} className="text-left font-medium px-2 py-1.5">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {p.candidates.map((c) => (
                          <tr key={c.index} className="border-t align-middle">
                            <td className="px-2 py-1.5">
                              <span className="font-medium">{c.name}</span>
                              {c.position && <span className="text-gray-500"> · {c.position}</span>}
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">{formatAmount(c.amount)}</td>
                            <td className="px-2 py-1.5">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full font-medium ${CANDIDATE_STATUS[c.status]?.color}`}
                              >
                                {CANDIDATE_STATUS[c.status]?.text}
                              </span>
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              {c.deducted != null ? (
                                <span className="text-purple-700 font-semibold">
                                  {formatAmount(c.deducted)}
                                </span>
                              ) : c.status === "NOT_JOINED" ? (
                                <span className="text-gray-400">Not needed</span>
                              ) : (
                                "-"
                              )}
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              {c.used != null ? (
                                <>
                                  {formatAmount(c.used)}
                                  {c.refunded != null && (
                                    <span className="block text-green-700">
                                      left early, {formatAmount(c.refunded)} refunded
                                    </span>
                                  )}
                                </>
                              ) : (
                                "-"
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-right space-y-1">
                              {c.canRefund && (
                                <button
                                  type="button"
                                  onClick={() => openRefund(offer, c)}
                                  className="px-3 py-1 rounded-lg border border-green-600 text-green-700 hover:bg-green-50 font-medium whitespace-nowrap"
                                >
                                  Left early
                                </button>
                              )}
                              {c.canDeduct && !p.closed && (
                                <button
                                  type="button"
                                  onClick={() => openDeduct(offer, c)}
                                  className="px-3 py-1 rounded-lg bg-purple-700 hover:bg-purple-800 text-white font-medium"
                                >
                                  Deduct
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    You can deduct once a candidate has accepted the offer; joining can be marked
                    later in the Offer Letters tab. If a candidate resigns before the end, use
                    “Left early” to give the unused part back to the PI.
                  </p>
                </div>
              )}

              {/* Task 2: return to the PI */}
              {!p.closed && (
                <div className="mt-5">
                  <p className="font-semibold text-gray-700 mb-2">
                    2. Return the unused amount to the PI's project
                  </p>
                  <button
                    type="button"
                    disabled={p.returnable <= 0}
                    onClick={() => openReturn(offer)}
                    className="w-full px-3 py-2 rounded-lg text-sm font-semibold text-white bg-green-600 hover:bg-green-700 disabled:bg-gray-300 disabled:cursor-not-allowed"
                  >
                    {p.returnable > 0
                      ? `Return up to ${formatAmount(p.returnable)} to PI`
                      : "Nothing to return yet"}
                  </button>
                  {p.returnable <= 0 && p.committed > 0 && (
                    <p className="text-xs text-gray-500 mt-1">
                      {formatAmount(p.committed)} is kept for candidates whose amount is not
                      deducted yet. Deduct for them, or mark who did not join, to free the rest.
                    </p>
                  )}
                </div>
              )}

              {/* What R&D has done */}
              {ledger.length > 0 && (
                <div className="mt-5">
                  <p className="font-semibold text-gray-700 mb-2">Settlement history</p>
                  <ul className="space-y-1 text-sm">
                    {ledger.map((e, i) => (
                      <li key={i} className="rounded-lg bg-gray-50 px-3 py-2 text-gray-700">
                        {e.type === "REFUND" ? (
                          <>
                            <span className="font-semibold text-green-700">
                              Refunded {formatAmount(e.amount)} to PI
                            </span>{" "}
                            — {p.candidates[e.candidateIndex]?.name || "candidate"} left early
                          </>
                        ) : e.type === "DEDUCT" ? (
                          <>
                            <span className="font-semibold text-purple-700">
                              Deducted {formatAmount(e.amount)}
                            </span>{" "}
                            for {p.candidates[e.candidateIndex]?.name || "candidate"}
                          </>
                        ) : (
                          <span className="font-semibold text-green-700">
                            Returned {formatAmount(e.amount)} to PI
                          </span>
                        )}{" "}
                        · {e.by} · {formatDate(e.at)}
                        {e.remarks && <span className="text-gray-500"> — {e.remarks}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <SettlementModal
        task={task}
        submitting={submitting}
        onClose={() => setTask(null)}
        onConfirm={submitTask}
      />
    </div>
  );
}
