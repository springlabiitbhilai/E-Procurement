import {
  WORKFLOW_STEPS,
  ACTION_LABELS,
} from "../utils/recruitmentWorkflow";
import useHistoryVerification from "../utils/useHistoryVerification";
import SignatureBadge from "./SignatureBadge";

// Which step is current for each stage (1-based), same as the PI dashboard.
// PUBLISHED is 9: every step is complete.
const STAGE_STEP = {
  DRRD_VERIFICATION: 2,
  RND_FUND_CHECK: 3,
  DRRD_REVIEW: 4,
  DORD_APPROVAL: 5,
  DRRD_DISPATCH: 6,
  MEDIA_PUBLISH: 8,
  PUBLISHED: 9,
};

// Step at which a rejection can happen, by the stage stored in the history
const REJECT_STEP = {
  DRRD_VERIFICATION: 2,
  DRRD_REVIEW: 4,
  DORD_APPROVAL: 5,
};

const STEP_STYLE = {
  done: "bg-green-100 text-green-700",
  current: "bg-blue-600 text-white",
  pending: "bg-gray-100 text-gray-500",
  rejected: "bg-red-600 text-white",
};

const buildSteps = (recruitment) => {
  const { stage, status } = recruitment;
  const labels = WORKFLOW_STEPS.map((step) => step.label);

  // Rejected: show the steps up to where it stopped
  if (stage === "SENT_TO_PI" && status === "Rejected") {
    const rejection = [...(recruitment.history || [])]
      .reverse()
      .find((entry) =>
        ["REJECT", "REJECTED", "FUND_NOT_AVAILABLE"].includes(entry.action),
      );
    const at = REJECT_STEP[rejection?.stage] || 6;

    return labels.slice(0, at).map((label, i) =>
      i + 1 < at
        ? { label, state: "done" }
        : { label: `Rejected at ${label}`, state: "rejected" },
    );
  }

  // Approved before the media cell step existed
  if (stage === "SENT_TO_PI") {
    return labels.slice(0, 7).map((label) => ({ label, state: "done" }));
  }

  const current = STAGE_STEP[stage] || 2;

  return labels.map((label, i) => ({
    label,
    state:
      i + 1 < current ? "done" : i + 1 === current ? "current" : "pending",
  }));
};

// Step-by-step progress of a recruitment request, with its signed history
export default function WorkflowTracker({ recruitment, showHistory = true }) {
  const verification = useHistoryVerification(recruitment, showHistory);

  const steps = buildSteps(recruitment);

  return (
    <div>
      <ol aria-label="Request progress" className="flex flex-wrap gap-2">
        {steps.map((step, index) => (
          <li
            key={step.label}
            aria-current={step.state === "current" ? "step" : undefined}
            className={`px-3 py-1 rounded-full text-xs font-semibold ${
              STEP_STYLE[step.state]
            }`}
          >
            {step.state === "done" && "✓ "}
            {index + 1}. {step.label}
          </li>
        ))}
      </ol>

      {showHistory && recruitment.history?.length > 0 && (
        <ul className="mt-4 space-y-2 text-sm">
          {recruitment.history.map((entry) => (
            <li
              key={entry._id || entry.at}
              className="border-l-4 border-blue-200 pl-3"
            >
              <p>
                <span className="font-semibold">{entry.role}</span>
                {entry.by && ` (${entry.by})`}:{" "}
                {ACTION_LABELS[entry.action] || entry.action}
                <span className="text-gray-400">
                  {" "}
                  · {new Date(entry.at).toLocaleString()}
                </span>
              </p>

              <SignatureBadge
                result={verification.results[entry._id]}
                loading={verification.loading}
              />

              {verification.results[entry._id]?.status !== "valid" &&
                verification.results[entry._id]?.message && (
                  <p className="text-xs text-gray-500">
                    {verification.results[entry._id].message}
                  </p>
                )}

              {entry.remarks && (
                <p className="text-gray-600">Remarks: {entry.remarks}</p>
              )}
            </li>
          ))}
        </ul>
      )}

      {showHistory && verification.error && (
        <p className="mt-2 text-xs text-red-600">{verification.error}</p>
      )}
    </div>
  );
}
