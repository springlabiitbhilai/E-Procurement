import { useEffect, useState } from "react";
import { axiosInstance } from "../../config/api";
import {
  STAGE_LABELS,
  signWorkflowAction,
} from "../../utils/recruitmentWorkflow";
import DecisionModal from "../../components/DecisionModel";
import WorkflowTracker from "../../components/WorkflowTracker";
import PreviousSignaturesCheck from "../../components/PreviousSignaturesCheck";
import RecruitmentFundDetails from "../../components/RecruitmentFundDetails";
import { usePreviousSignatureChecks } from "../../utils/useHistoryVerification";
import ListFilterBar from "../../components/ListFilterBar";
import { matchesSearch } from "../../utils/listFilter";

// R&D desk of the recruitment workflow: requests forwarded by DRRD wait
// here for a fund availability check, then go back to DRRD

const formatAmount = (value) => `₹${Number(value || 0).toLocaleString()}`;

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

// refreshKey: bumped by the dashboard's Refresh button to reload the list
export default function RndFundCheckList({ onDecision, refreshKey = 0 }) {
  const [recruitments, setRecruitments] = useState([]);
  // PENDING | AVAILABLE | NOT_AVAILABLE | CHECKED (all checked)
  const [filter, setFilter] = useState("PENDING");
  const [search, setSearch] = useState("");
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
  }, [refreshKey]);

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

  const available = checked.filter((r) => r.fundCheck.available);
  const notAvailable = checked.filter((r) => !r.fundCheck.available);

  const byFilter = {
    PENDING: pending,
    AVAILABLE: available,
    NOT_AVAILABLE: notAvailable,
    CHECKED: checked,
  }[filter];

  const list = byFilter.filter((r) => {
    const data = r.signedPayload || {};
    return matchesSearch(search, [
      data.projectTitle,
      data.projectCode,
      data.piName,
      data.piEmail,
      data.piDepartment,
      data.fundHead,
      STAGE_LABELS[r.stage] || r.stage,
      ...(data.positions || []).map((p) => p.positionName),
    ]);
  });

  return (
    <div>
      <ListFilterBar
        filters={[
          { key: "PENDING", label: "Awaiting Fund Check", count: pending.length, badge: pending.length },
          { key: "AVAILABLE", label: "Fund Available", count: available.length },
          { key: "NOT_AVAILABLE", label: "Fund Not Available", count: notAvailable.length },
          { key: "CHECKED", label: "All Checked", count: checked.length },
        ]}
        filter={filter}
        onFilter={setFilter}
        search={search}
        onSearch={setSearch}
        placeholder="Search by title, project code, PI, department, head or position"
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
                ? "No recruitment requests awaiting fund check."
                : "No checked recruitment requests."}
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

          // Fund position of the project, in the shape the shared
          // RecruitmentFundDetails table expects
          const project =
            projectsByCode[recruitment.signedPayload?.projectCode];
          const withFunds = {
            ...recruitment,
            projectFunds: project && {
              totalFundReceived:
                Number(project.piSubmission?.signedPayload?.totalFundReceived) ||
                0,
              divisionHeads: project.piSubmission?.signedPayload?.divisionHeads || {},
              blockedFunds: project.blockedFunds || {},
              utilisedFunds: project.utilisedFunds || {},
            },
          };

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

                {/* Positions + all fund heads (same table as DRRD/Dean) */}
                <RecruitmentFundDetails recruitment={withFunds} />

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
                      rel="noopener noreferrer"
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
