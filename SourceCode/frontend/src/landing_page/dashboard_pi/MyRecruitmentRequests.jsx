import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { axiosInstance } from "../../config/api";
import BackButton from "../../components/BackButton";
import { STAGE_LABELS } from "../../utils/recruitmentWorkflow";
import PreviousSignaturesCheck from "../../components/PreviousSignaturesCheck";
import { usePreviousSignatureChecks } from "../../utils/useHistoryVerification";
import ListFilterBar from "../../components/ListFilterBar";
import { matchesSearch } from "../../utils/listFilter";

// PI view of recruitment requests:
// PI -> DRRD -> R&D -> DRRD -> DORD -> DRRD -> (PI + MEDIA CELL) -> PUBLISHED

const formatAmount = (value) => `₹${Number(value || 0).toLocaleString()}`;

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString() : "";

const formatDateTime = (value) =>
  value ? new Date(value).toLocaleString() : "";

// What each signed action is called in the timeline
const ACTION_LABEL = {
  SUBMITTED: "Submitted",
  FORWARD: "Forwarded",
  REJECT: "Rejected",
  FUND_AVAILABLE: "Fund available",
  FUND_NOT_AVAILABLE: "Fund not available",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  SEND_TO_PI: "Sent to PI",
  PUBLISHED: "Uploaded to website",
};

// Only allow normal web links to be shown as clickable links
const isWebUrl = (url) => /^https?:\/\//i.test((url || "").trim());

// ---------------------------------------------------------------------------
// Per-step signature badge
// Reads the result of GET /api/recruitment/:id/verify-history. A step is only
// shown as verified when its result clearly says so; anything unreadable is
// shown as "Cannot verify" instead of guessing.
// ---------------------------------------------------------------------------

const resultOk = (r) => {
  if (r == null) return null;
  if (typeof r === "boolean") return r;

  for (const key of ["valid", "verified", "ok", "isValid", "signatureValid"]) {
    if (typeof r[key] === "boolean") return r[key];
  }

  const status = String(r.status ?? "").toLowerCase();
  if (["valid", "verified", "ok", "success"].includes(status)) return true;
  if (["invalid", "failed", "error", "tampered"].includes(status)) return false;

  return null;
};

const lineStatus = (check, entries, index) => {
  if (!check || check.loading) return "checking";
  if (check.error) return "unknown";

  const raw = check.results;
  const results = Array.isArray(raw) ? raw : raw ? Object.values(raw) : [];

  // Results come back in the same order as the history entries
  let item = results.length === entries.length ? results[index] : undefined;

  if (item === undefined) {
    const entry = entries[index];
    item = results.find(
      (r) => r && r.stage === entry.stage && r.action === entry.action,
    );
  }

  const ok = resultOk(item);
  return ok === true ? "valid" : ok === false ? "invalid" : "unknown";
};

const LINE_BADGE = {
  valid: { text: "✓ Signature verified", cls: "bg-green-100 text-green-700" },
  invalid: { text: "✕ Signature failed", cls: "bg-red-100 text-red-700" },
  unknown: { text: "? Cannot verify", cls: "bg-yellow-100 text-yellow-800" },
  checking: { text: "Verifying…", cls: "bg-gray-100 text-gray-600" },
};

// ---------------------------------------------------------------------------
// Progress steps
// ---------------------------------------------------------------------------

const STEPS = [
  "PI Submitted",
  "DRRD Verification",
  "R&D Fund Check",
  "DRRD Review",
  "DORD Approval",
  "DRRD Dispatch",
  "Sent to PI & Media Cell",
  "Website Upload",
];

// Which step is current for each stage (1-based).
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

// Stages from which the PI may see the final decision and files
const DISPATCHED = ["SENT_TO_PI", "MEDIA_PUBLISH", "PUBLISHED"];

const STAGE_TEXT = {
  MEDIA_PUBLISH: "Waiting for the media cell to upload it to the website",
  PUBLISHED: "Live on the website",
};

const buildSteps = (request, rejection) => {
  const { stage, status } = request;

  // Rejected: show the steps up to where it stopped
  if (stage === "SENT_TO_PI" && status === "Rejected") {
    const at = REJECT_STEP[rejection?.stage] || 6;

    return STEPS.slice(0, at).map((label, i) =>
      i + 1 < at
        ? { label, state: "done" }
        : { label: `Rejected at ${label}`, state: "rejected" },
    );
  }

  // Approved before the media cell step existed
  if (stage === "SENT_TO_PI") {
    return STEPS.slice(0, 7).map((label) => ({ label, state: "done" }));
  }

  const current = STAGE_STEP[stage] || 2;

  return STEPS.map((label, i) => ({
    label,
    state:
      i + 1 < current ? "done" : i + 1 === current ? "current" : "pending",
  }));
};

const STEP_STYLE = {
  done: "bg-green-100 text-green-700",
  current: "bg-blue-600 text-white",
  pending: "bg-gray-100 text-gray-500",
  rejected: "bg-red-600 text-white",
};

function ProgressSteps({ steps }) {
  return (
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
  );
}

const getBadgeColor = (label) => {
  switch (label) {
    case "Live on Website":
      return "bg-blue-100 text-blue-700";

    case "Approved":
      return "bg-green-100 text-green-700";

    case "Rejected":
      return "bg-red-100 text-red-700";

    default:
      return "bg-yellow-100 text-yellow-700";
  }
};

// Status badge of a request (same rules as the card's badge)
const badgeOf = (request) => {
  const { stage } = request;
  const rejected = stage === "SENT_TO_PI" && request.status === "Rejected";
  if (stage === "PUBLISHED") return "Live on Website";
  if (rejected) return "Rejected";
  if (stage === "MEDIA_PUBLISH" || DISPATCHED.includes(stage)) return "Approved";
  return "In Progress";
};

const STATUS_FILTERS = ["In Progress", "Approved", "Live on Website", "Rejected"];

export default function MyRecruitmentRequests() {
  const navigate = useNavigate();
  const [requests, setRequests] = useState([]);
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");

  // Phase 2: offer letter request per published advertisement
  // (recruitmentId -> request); a rejected one can be submitted again
  const [offerByAd, setOfferByAd] = useState({});

  useEffect(() => {
    axiosInstance
      .get(`/api/offers/my`)
      .then((res) => {
        const map = {};
        (res.data.requests || [])
          .filter((r) => r.status !== "Rejected")
          .forEach((r) => {
            map[r.recruitmentId] = r;
          });
        setOfferByAd(map);
      })
      .catch((err) => console.error(err));
  }, []);
  const [loading, setLoading] = useState(true);
  const [lineChecks, setLineChecks] = useState({}); // requestId -> { results }

  useEffect(() => {
    const fetchRequests = async () => {
      try {
        const res = await axiosInstance.get(`/api/recruitment/my-requests`);

        setRequests(res.data);
      } catch (err) {
        console.error(err);

        alert(err.response?.data?.message || "Failed to fetch requests");
      } finally {
        setLoading(false);
      }
    };

    fetchRequests();
  }, []);

  // Verify every signed step of every request
  useEffect(() => {
    if (!requests.length) return;

    let cancelled = false;

    setLineChecks(
      Object.fromEntries(requests.map((r) => [r._id, { loading: true }])),
    );

    Promise.all(
      requests.map(async (r) => {
        try {
          const res = await axiosInstance.get(
            `/api/recruitment/${r._id}/verify-history`,
          );
          return [r._id, { results: res.data?.results }];
        } catch (err) {
          console.error("verify-history failed", err);
          return [r._id, { error: true }];
        }
      }),
    ).then((pairs) => {
      if (!cancelled) setLineChecks(Object.fromEntries(pairs));
    });

    return () => {
      cancelled = true;
    };
  }, [requests]);

  // Re-verifies every signed step of each request (same check the other
  // dashboards use). Must stay above the early return below.
  const signatureChecks = usePreviousSignatureChecks(requests) || {};

  if (loading) {
    return <p className="p-10">Loading...</p>;
  }

  // Published advertisements still waiting for phase 2 (no submitted
  // offer letter request; a saved draft still counts as waiting)
  const offerTodo = requests
    .filter(
      (r) =>
        r.stage === "PUBLISHED" &&
        !["Pending", "Completed"].includes(offerByAd[r._id]?.status),
    )
    .map((r) => ({
      request: r,
      draft: offerByAd[r._id]?.status === "Draft",
    }));

  const filters = [
    { key: "All", label: "All", count: requests.length },
    ...STATUS_FILTERS.map((key) => ({
      key,
      label: key,
      count: requests.filter((r) => badgeOf(r) === key).length,
    })),
  ];

  const visibleRequests = requests.filter((r) => {
    if (filter !== "All" && badgeOf(r) !== filter) return false;
    const sp = r.signedPayload || {};
    return matchesSearch(search, [
      sp.projectTitle,
      sp.projectCode,
      sp.fundHead,
      sp.piName,
      sp.department,
      sp.piDepartment,
      ...(sp.positions || []).map((p) => p.positionName),
      badgeOf(r),
      STAGE_TEXT[r.stage] || STAGE_LABELS[r.stage] || r.stage,
    ]);
  });

  return (
    <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6 md:p-8">
      <BackButton />

      <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 mb-6">
        My Recruitment Requests
      </h1>

      {/* Phase 2 reminder: published advertisements whose offer letter
          request has not been submitted yet */}
      {offerTodo.length > 0 && (
        <div
          role="alert"
          className="mb-6 p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-900"
        >
          <p className="font-semibold">
            ⚠ Next step: request the offer letters for {offerTodo.length}{" "}
            published advertisement{offerTodo.length > 1 ? "s" : ""}
          </p>
          <p className="text-sm mt-1">
            After the interviews, fill the selection details, get the MoM
            signed by the committee and submit the offer letter request.
          </p>

          <ul className="mt-3 space-y-2">
            {offerTodo.map(({ request, draft }) => (
              <li
                key={request._id}
                className="flex flex-wrap items-center justify-between gap-2 bg-white/70 rounded-lg px-3 py-2"
              >
                <span className="text-sm">
                  <span className="font-medium">
                    {request.signedPayload?.projectTitle}
                  </span>{" "}
                  ({request.signedPayload?.projectCode})
                  {draft && (
                    <span className="ml-2 text-xs text-amber-700">
                      · draft saved
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/offer-letter-request/${request._id}`)
                  }
                  className="px-3 py-1.5 rounded-lg bg-amber-500 text-white text-sm font-medium hover:bg-amber-600"
                >
                  {draft ? "Continue draft" : "Start"}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {requests.length === 0 && (
        <div className="bg-white rounded-xl p-10 text-center shadow">
          <p className="text-gray-500">No recruitment requests yet.</p>
        </div>
      )}

      {requests.length > 0 && (
        <ListFilterBar
          filters={filters}
          filter={filter}
          onFilter={setFilter}
          search={search}
          onSearch={setSearch}
          placeholder="Search by project, code, position, head or status"
          shown={visibleRequests.length}
          total={requests.length}
        />
      )}

      {requests.length > 0 && visibleRequests.length === 0 && (
        <div className="bg-white rounded-xl p-10 text-center shadow">
          <p className="text-gray-500">No results match your search/filter.</p>
        </div>
      )}

      <div className="grid gap-6">
        {visibleRequests.map((request) => {
          const stage = request.stage;

          const dispatched = DISPATCHED.includes(stage);
          const rejected = stage === "SENT_TO_PI" && request.status === "Rejected";
          const awaitingUpload = stage === "MEDIA_PUBLISH";
          const published = stage === "PUBLISHED";
          // Published, but the offer letter request is not submitted yet
          const waitingOffer =
            published &&
            !["Pending", "Completed"].includes(offerByAd[request._id]?.status);
          const approved = awaitingUpload || published || (dispatched && !rejected);

          // Latest rejection remark from DRRD, R&D or DORD
          const rejection = [...(request.history || [])]
            .reverse()
            .find((entry) =>
              ["REJECT", "REJECTED", "FUND_NOT_AVAILABLE"].includes(
                entry.action,
              ),
            );

          // Media cell's signed "published" entry
          const publishEntry = (request.history || []).find(
            (entry) =>
              entry.stage === "MEDIA_PUBLISH" && entry.action === "PUBLISHED",
          );
          const publishNote = (publishEntry?.remarks || "").trim();

          const badgeText = published
            ? "Live on Website"
            : rejected
              ? "Rejected"
              : approved
                ? "Approved"
                : "In Progress";

          const steps = buildSteps(request, rejection);

          return (
            <div
              key={request._id}
              className={`bg-white rounded-2xl shadow p-6 ${
                waitingOffer ? "ring-2 ring-amber-400" : ""
              }`}
            >
              {/* Phase 2 not submitted yet for this published advertisement */}
              {waitingOffer && (
                <p className="mb-3 inline-block px-3 py-1 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold">
                  Next step: Offer Letters
                </p>
              )}
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
                <div>
                  <h2 className="text-xl font-bold text-gray-800">
                    {request.signedPayload?.projectTitle}
                  </h2>

                  <p className="text-sm text-gray-500">
                    {request.signedPayload?.projectCode} ·{" "}
                    {request.signedPayload?.fundHead} ·{" "}
                    {formatAmount(request.signedPayload?.requestedAmount)}
                  </p>
                </div>

                <div className="text-right">
                  <span
                    className={`px-3 py-1 rounded-full text-sm font-medium ${getBadgeColor(
                      badgeText,
                    )}`}
                  >
                    {badgeText}
                  </span>

                  <p className="text-sm text-blue-700 mt-2">
                    {STAGE_TEXT[stage] || STAGE_LABELS[stage] || stage}
                  </p>
                </div>
              </div>

              <div className="mt-5">
                <ProgressSteps steps={steps} />
              </div>

              {/* Who signed each step, and when */}
              {(request.history || []).length > 0 && (
                <ul aria-label="Signed steps" className="mt-4 space-y-2 text-sm">
                  {request.history.map((entry, index) => {
                    const badge =
                      LINE_BADGE[
                        lineStatus(
                          lineChecks[request._id],
                          request.history,
                          index,
                        )
                      ];

                    return (
                    <li
                      key={`${entry.stage}-${entry.action}-${index}`}
                      className="border-l-4 border-blue-200 pl-3"
                    >
                      <p className="text-gray-900">
                        <span className="font-semibold">{entry.role}</span> (
                        {entry.by}):{" "}
                        {ACTION_LABEL[entry.action] || entry.action}
                        <span className="text-gray-400">
                          {" "}
                          · {formatDateTime(entry.at)}
                        </span>
                        <span
                          className={`ml-2 px-2 py-0.5 rounded-full text-xs font-medium ${badge.cls}`}
                        >
                          {badge.text}
                        </span>
                      </p>

                      {entry.remarks && (
                        <p className="text-gray-600">
                          Remarks: {entry.remarks}
                        </p>
                      )}
                    </li>
                    );
                  })}
                </ul>
              )}

              {/* Signature verification result for every step above */}
              {(request.history || []).length > 0 && (
                <div className="mt-3">
                  <PreviousSignaturesCheck check={signatureChecks[request._id]} />
                </div>
              )}

              {rejected && rejection?.remarks && (
                <p className="mt-4 bg-red-50 text-red-700 rounded-lg p-3 text-sm">
                  <span className="font-semibold">Reason:</span>{" "}
                  {rejection.remarks}
                </p>
              )}

              {/* Approved: files are with the PI and the media cell */}
              {awaitingUpload && (
                <div className="mt-4 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
                  <p className="font-semibold">All approvals are complete.</p>
                  <p className="mt-1">
                    The approved files are with you and with the media cell. You
                    do not need to send them. The media cell uploads the
                    advertisement to the website, and this page updates when it
                    is live.
                  </p>
                </div>
              )}

              {/* Published by the media cell */}
              {published && (
                <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
                  <p className="font-semibold">Live on the website</p>

                  {(publishEntry?.at || publishEntry?.by) && (
                    <p className="mt-1">
                      Uploaded by the media cell
                      {publishEntry?.by && ` (${publishEntry.by})`}
                      {publishEntry?.at &&
                        ` on ${formatDate(publishEntry.at)}`}
                      .
                    </p>
                  )}

                  {isWebUrl(publishNote) ? (
                    <a
                      href={publishNote}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-block text-blue-700 underline break-all"
                    >
                      View on the website
                    </a>
                  ) : (
                    publishNote && (
                      <p className="mt-1">
                        <span className="font-semibold">Note:</span>{" "}
                        {publishNote}
                      </p>
                    )
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-4 mt-5 text-sm">
                {request.recruitmentAdPath && (
                  <a
                    href={request.recruitmentAdPath}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline"
                  >
                    Advertisement
                  </a>
                )}

                {/* Signed letter once DRRD has sent the approved file;
                    before that (or for older requests) the draft */}
                {(request.finalApprovalLetterPath ||
                  request.approvalLetterPath) && (
                  <a
                    href={
                      request.finalApprovalLetterPath ||
                      request.approvalLetterPath
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline"
                  >
                    {request.finalApprovalLetterPath
                      ? "Approval Letter (Signed)"
                      : "Approval Letter"}
                  </a>
                )}

                {request.attachment && (
                  <a
                    href={request.attachment}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline"
                  >
                    Application Form
                  </a>
                )}
              </div>

              {/* Phase 2: after the advertisement is published and the
                  interviews are done, request the offer letters */}
              {published && (
                <div className="mt-5 pt-4 border-t flex flex-wrap items-center gap-3">
                  {offerByAd[request._id]?.status === "Draft" ? (
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/offer-letter-request/${request._id}`)
                      }
                      className="px-4 py-2 rounded-lg bg-amber-500 text-white text-sm font-medium hover:bg-amber-600"
                    >
                      Continue Offer Request (draft)
                    </button>
                  ) : offerByAd[request._id] ? (
                    <>
                      <span className="text-sm text-gray-700">
                        Offer letter request:{" "}
                        <span className="font-semibold">
                          {offerByAd[request._id].status === "Completed"
                            ? "Offer letters issued"
                            : "In progress"}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => navigate("/my-offer-requests")}
                        className="text-blue-600 text-sm hover:underline"
                      >
                        View
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/offer-letter-request/${request._id}`)
                      }
                      className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
                    >
                      Request Offer Letters
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
