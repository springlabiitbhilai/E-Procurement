import { useEffect, useState } from "react";
import { axiosInstance } from "../../config/api";
import {
  STAGE_LABELS,
  signWorkflowAction,
} from "../../utils/recruitmentWorkflow";
import DecisionModal from "../../components/DecisionModel";
import WorkflowTracker from "../../components/WorkflowTracker";
import PreviousSignaturesCheck from "../../components/PreviousSignaturesCheck";
import { usePreviousSignatureChecks } from "../../utils/useHistoryVerification";

// R&D desk of the recruitment workflow: requests forwarded by DRRD wait
// here for a fund availability check, then go back to DRRD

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
const formatMonths = (months) =>
  Number(months.toFixed(2)).toLocaleString();

// One line per position: salary x staff x months = amount
const getPositionCosts = (positions = []) =>
  positions.map((p) => {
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

const FUND_ACTIONS = {
  FUND_AVAILABLE: {
    action: "FUND_AVAILABLE",
    label: "Fund Available",
    type: "approve",
  },
  FUND_NOT_AVAILABLE: {
    action: "FUND_NOT_AVAILABLE",
    label: "Fund Not Available",
    type: "reject",
  },
};

export default function RndFundCheckList({onDecision}) {
  const [recruitments, setRecruitments] = useState([]);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [decision, setDecision] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  // Approved projects by project code, for the sanctioned totals
  const [projectsByCode, setProjectsByCode] = useState({});
  const fetchRecruitments = async () => {
    try {
      setLoading(true);

      const [res, projectsRes] = await Promise.all([
        axiosInstance.get(`/api/recruitment`),
        // Totals are optional: the list still works if this call fails
        axiosInstance
          .get(`/api/projects?status=APPROVED`)
          .catch(() => ({ data: [] })),
      ]);

      setRecruitments(res.data.recruitments || []);

      const byCode = {};
      (projectsRes.data || []).forEach((project) => {
        const code = project.rndDecision?.signedPayload?.projectCode;
        if (code) byCode[code] = project;
      });
      setProjectsByCode(byCode);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRecruitments();
  }, []);

  const submitDecision = async ({ privateKeyFile, reason }) => {
    const { recruitment, action } = decision;

    try {
      setSubmitting(true);

      const { payload, signature } = await signWorkflowAction({
        privateKeyFile,
        recruitment,
        action: action.action,
        remarks: reason,
      });

      await axiosInstance.put(
        `/api/recruitment/${recruitment._id}/fund-check`,
        {
          action: action.action,
          remarks: reason,
          payload,
          signature,
        },
      );

      alert("Fund check sent back to DRRD");

      setDecision(null);

      fetchRecruitments();
      onDecision?.();
    } catch (err) {
      console.error(err);

      alert(err.response?.data?.message || "Fund check failed");
    } finally {
      setSubmitting(false);
    }
  };

  const pending = recruitments.filter((r) => r.stage === "RND_FUND_CHECK");

  // PI and DRRD signatures must verify before R&D confirms a fund
  const chainChecks = usePreviousSignatureChecks(pending);

  // Requests R&D has already checked
  const checked = recruitments.filter(
    (r) => r.stage !== "RND_FUND_CHECK" && r.fundCheck,
  );

  const list = showAll ? checked : pending;

  return (
    <div>
      <div className="flex gap-3 mb-8">
        {[
          { key: false, label: `Awaiting Fund Check (${pending.length})` },
          { key: true, label: `Checked (${checked.length})` },
        ].map((item) => (
          <button
            key={item.label}
            onClick={() => setShowAll(item.key)}
            className={`px-5 py-2 rounded-lg font-medium transition ${
              showAll === item.key
                ? "bg-blue-600 text-white"
                : "bg-white border"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {loading && <p className="text-gray-600">Loading...</p>}

      {!loading && list.length === 0 && (
        <div className="bg-white rounded-xl p-10 text-center shadow">
          <p className="text-gray-500">
            {showAll
              ? "No checked recruitment requests."
              : "No recruitment requests awaiting fund check."}
          </p>
        </div>
      )}

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
        {list.map((recruitment) => {
          const expanded = expandedId === recruitment._id;
          const isPending = recruitment.stage === "RND_FUND_CHECK";
          const chainCheck = chainChecks[recruitment._id];
          const chainVerified = chainCheck?.status === "valid";
          const sufficient =
            recruitment.liveFundAmount >=
            (recruitment.signedPayload?.requestedAmount || 0);

          // Total fund received, as the PI registered it on the project
          const project =
            projectsByCode[recruitment.signedPayload?.projectCode];
          const totalFundReceived =
            Number(project?.piSubmission?.signedPayload?.totalFundReceived) ||
            0;

          // Every head of the project: sanctioned (signed by the PI, never
          // changed) - booked by advertisements - utilised by issued offer
          // letters = available
          const allHeads = Object.entries(
            project?.piSubmission?.signedPayload?.divisionHeads || {},
          ).map(([head, amount]) => {
            const total = Number(amount) || 0;
            const blocked = Number(project?.blockedFunds?.[head]) || 0;
            const utilised = Number(project?.utilisedFunds?.[head]) || 0;

            return {
              head,
              total,
              blocked,
              utilised,
              available: total - blocked - utilised,
            };
          });

          // Last column: the whole project (total fund received)
          const totalBlocked = allHeads.reduce((s, h) => s + h.blocked, 0);
          const totalUtilised = allHeads.reduce((s, h) => s + h.utilised, 0);
          const fundColumns = [
            ...allHeads,
            {
              head: "Total Fund Received",
              total: totalFundReceived,
              blocked: totalBlocked,
              utilised: totalUtilised,
              available: totalFundReceived - totalBlocked - totalUtilised,
              projectTotal: true,
            },
          ];

          return (
            <div
              key={recruitment._id}
              className="bg-white rounded-2xl shadow p-6 hover:shadow-lg transition"
            >
              <h2 className="text-xl font-bold text-gray-800">
                {recruitment.signedPayload?.projectTitle}
              </h2>

              <p className="text-sm text-gray-500 mt-1">
                {recruitment.signedPayload?.projectCode}
              </p>

              <p className="text-sm font-medium text-blue-700 mt-2">
                {STAGE_LABELS[recruitment.stage] || recruitment.stage}
              </p>

              <div className="mt-4 space-y-2 text-sm">
                <p>
                  <span className="font-semibold">PI Name:</span>{" "}
                  {recruitment.signedPayload?.piName}
                </p>

                <p>
                  <span className="font-semibold">Fund Head:</span>{" "}
                  {recruitment.signedPayload?.fundHead}
                </p>

                <p>
                  <span className="font-semibold">Requested:</span>{" "}
                  {formatAmount(recruitment.signedPayload?.requestedAmount)}
                </p>

                {/* How the requested amount is made up:
                    salary x staff x months for each position */}

                {(recruitment.signedPayload?.positions || []).length > 0 && (
                  <div>
                    <p className="font-semibold mb-1">Positions:</p>
                    <ul className="space-y-1">
                      {getPositionCosts(recruitment.signedPayload.positions).map(
                        (p, index) => (
                          <li
                            key={`${p.name}-${index}`}
                            className="bg-gray-50 rounded-lg px-3 py-2"
                          >
                            <p className="font-medium text-gray-800">
                              {p.name}
                            </p>
                            <p className="text-gray-600">
                              {formatAmount(p.salary)} × {p.staff} staff ×{" "}
                              {formatMonths(p.months)} month
                              {p.months === 1 ? "" : "s"} ={" "}
                              <span className="font-semibold text-gray-800">
                                {formatAmount(p.amount)}
                              </span>
                            </p>
                          </li>
                        ),
                      )}
                    </ul>
                  </div>
                )}

                {/* Project total + all heads, requested head highlighted */}

                {allHeads.length > 0 && (
                  <div className="pt-2">
                    <p className="font-semibold mb-1">All Fund Heads</p>
                    <div className="overflow-x-auto rounded-lg border">
                      {/* Heads across, amounts down; requested head column
                          highlighted */}
                      <table className="w-full text-xs">
                        <thead className="bg-gray-50 text-gray-500">
                          <tr>
                            <th className="text-left font-medium px-2 py-1.5" />
                            {fundColumns.map((col) => {
                              const requested =
                                col.head === recruitment.signedPayload?.fundHead;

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
                                  {/* allow a line break after each "/" so long
                                      names like Consumables/Contingency/Travel
                                      wrap instead of widening the column */}
                                  {col.head.replace(/\//g, "/​")}
                                  {requested && (
                                    <span className="block">(requested)</span>
                                  )}
                                </th>
                              );
                            })}
                          </tr>
                        </thead>
                        <tbody>
                          {[
                            { key: "total", label: "Fund Available", color: "" },
                            {
                              key: "blocked",
                              label: "Fund Booked",
                              color: "text-orange-600",
                            },
                            {
                              key: "utilised",
                              label: "Fund Utilised",
                              color: "text-purple-700",
                            },
                            { key: "available", label: "Closing Balance" },
                          ].map((row) => (
                            <tr key={row.key} className="border-t">
                              <th className="text-left font-medium text-gray-500 px-2 py-1.5 whitespace-nowrap">
                                {row.label}
                              </th>
                              {fundColumns.map((col) => {
                                const requested =
                                  col.head ===
                                  recruitment.signedPayload?.fundHead;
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

                {isPending && <PreviousSignaturesCheck check={chainCheck} />}

                {isPending ? (
                  <p className={sufficient ? "text-green-700" : "text-red-600"}>
                    <span className="font-semibold">Available in Head:</span>{" "}
                    {formatAmount(recruitment.liveFundAmount)}
                    {!sufficient && " (insufficient)"}
                  </p>
                ) : (
                  <p
                    className={
                      recruitment.fundCheck.available
                        ? "text-green-700"
                        : "text-red-600"
                    }
                  >
                    <span className="font-semibold">Your Check:</span>{" "}
                    {recruitment.fundCheck.available
                      ? "Fund available (blocked)"
                      : "Fund not available"}
                    {recruitment.fundCheck.remarks &&
                      ` - ${recruitment.fundCheck.remarks}`}
                  </p>
                )}
              </div>

              {/* Documents */}

              <div className="flex flex-wrap gap-4 mt-4 text-sm">
                {[
                  ["Advertisement", recruitment.recruitmentAdPath],
                  ["Approval Letter", recruitment.approvalLetterPath],
                  ["Application Form", recruitment.attachment],
                ]
                  .filter(([, url]) => url)
                  .map(([label, url]) => (
                    <a
                      key={label}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 hover:underline"
                    >
                      {label}
                    </a>
                  ))}
              </div>

              {expanded && (
                <div className="mt-4 border-t pt-4 text-sm">
                  <WorkflowTracker recruitment={recruitment} />
                </div>
              )}

              {isPending && (
                <div className="flex gap-3 mt-6">
                  {Object.values(FUND_ACTIONS).map((action) => {
                    // Cannot confirm a fund before the previous signatures
                    // verify, or a fund that is not there
                    const disabled =
                      action.action === "FUND_AVAILABLE" &&
                      (!chainVerified || !sufficient);

                    return (
                      <button
                        key={action.action}
                        disabled={disabled}
                        onClick={() => setDecision({ recruitment, action })}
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

              <button
                onClick={() =>
                  setExpandedId((current) =>
                    current === recruitment._id ? null : recruitment._id,
                  )
                }
                className="btn-primary mt-3 w-full"
              >
                {expanded ? "Hide Workflow" : "View Workflow"}
              </button>
            </div>
          );
        })}
      </div>

      <DecisionModal
        open={Boolean(decision)}
        type={decision?.action.type}
        title={decision?.action.label}
        description={
          decision?.action.action === "FUND_AVAILABLE"
            ? `${formatAmount(
                decision?.recruitment.signedPayload?.requestedAmount,
              )} will be blocked on "${
                decision?.recruitment.signedPayload?.fundHead
              }" and the request sent back to DRRD.`
            : "The request will be sent back to DRRD with your remarks."
        }
        confirmLabel={decision?.action.label}
        showReason
        reasonLabel="Remarks"
        requireReason={decision?.action.action === "FUND_NOT_AVAILABLE"}
        submitting={submitting}
        onClose={() => setDecision(null)}
        onConfirm={submitDecision}
      />
    </div>
  );
}
