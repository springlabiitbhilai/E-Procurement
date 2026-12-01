import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { axiosInstance } from "../../config/api";
import BackButton from "../../components/BackButton";
import { holdsFund } from "../../utils/offerWorkflow";
import OfferFundSummary from "../../components/OfferFundSummary";
import ListFilterBar from "../../components/ListFilterBar";
import { matchesSearch } from "../../utils/listFilter";

// PI view of offer letter requests (phase 2):
// PI -> DRRD -> R&D -> DRRD -> DORD -> DRRD -> R&D (offer letters issued)

const STEPS = [
  "PI Submitted",
  "DRRD Verification",
  "R&D Fund Check",
  "DRRD Review",
  "Dean Approval",
  "DRRD Dispatch",
  "Offer Letters Issued (R&D)",
];

// Which step is current for each stage (1-based). COMPLETED is 8: all done.
const STAGE_STEP = {
  DRRD_VERIFICATION: 2,
  RND_FUND_CHECK: 3,
  DRRD_REVIEW: 4,
  DORD_APPROVAL: 5,
  DRRD_DISPATCH: 6,
  RND_ISSUE_OFFER: 7,
  COMPLETED: 8,
};

const STAGE_TEXT = {
  DRRD_VERIFICATION: "With DRRD for verification",
  RND_FUND_CHECK: "With R&D for fund check",
  DRRD_REVIEW: "With DRRD for review",
  DORD_APPROVAL: "With the Dean for approval",
  DRRD_DISPATCH: "With DRRD for dispatch",
  RND_ISSUE_OFFER: "With R&D to issue offer letters",
  COMPLETED: "Offer letters issued",
  SENT_TO_PI: "Sent back to PI",
};

const STEP_STYLE = {
  done: "bg-green-100 text-green-700",
  current: "bg-blue-600 text-white",
  pending: "bg-gray-100 text-gray-500",
  rejected: "bg-red-600 text-white",
};

const formatAmount = (value) => `₹${Number(value || 0).toLocaleString("en-IN")}`;

// Joining status R&D marks after the offer letters
const JOINING = {
  OFFERED: { text: "Offer issued", color: "bg-yellow-100 text-yellow-800" },
  JOINED: { text: "Joined", color: "bg-green-100 text-green-700" },
  NOT_JOINED: { text: "Did not join", color: "bg-red-100 text-red-700" },
};

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString() : "";

const buildSteps = (request) => {
  if (request.status === "Rejected") {
    return [
      { label: STEPS[0], state: "done" },
      { label: "Sent back to PI", state: "rejected" },
    ];
  }

  const current = STAGE_STEP[request.stage] || 2;

  return STEPS.map((label, i) => ({
    label,
    state: i + 1 < current ? "done" : i + 1 === current ? "current" : "pending",
  }));
};

const getBadge = (request) =>
  request.status === "Completed"
    ? { text: "Completed", color: "bg-green-100 text-green-700" }
    : request.status === "Rejected"
      ? { text: "Rejected", color: "bg-red-100 text-red-700" }
      : { text: "In Progress", color: "bg-yellow-100 text-yellow-700" };

// Filter key of a request: Draft, In Progress, Completed or Rejected
const statusOf = (request) =>
  request.status === "Draft" ? "Draft" : getBadge(request).text;

const STATUS_FILTERS = ["In Progress", "Completed", "Rejected", "Draft"];

export default function MyOfferRequests() {
  const navigate = useNavigate();
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("All");
  const [search, setSearch] = useState("");

  useEffect(() => {
    axiosInstance
      .get(`/api/offers/my`)
      .then((res) => setRequests(res.data.requests || []))
      .catch((err) =>
        setError(err.response?.data?.message || "Failed to load requests"),
      )
      .finally(() => setLoading(false));
  }, []);

  const filters = [
    { key: "All", label: "All", count: requests.length },
    ...STATUS_FILTERS.map((key) => ({
      key,
      label: key,
      count: requests.filter((r) => statusOf(r) === key).length,
    })),
  ];

  const visibleRequests = requests.filter((r) => {
    if (filter !== "All" && statusOf(r) !== filter) return false;
    const form = r.signedPayload || {};
    return matchesSearch(search, [
      form.projectTitle,
      form.projectCode || r.projectCode,
      form.fundHead,
      ...(form.selectedCandidates || []).flatMap((c) => [c.name, c.position, c.email]),
      statusOf(r),
      STAGE_TEXT[r.stage] || r.stage,
    ]);
  });

  return (
    <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6">
      <BackButton />

      <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 mb-6">
        My Offer Letter Requests
      </h1>

      {loading && <p className="text-gray-600">Loading...</p>}

      {error && (
        <p className="bg-red-100 text-red-700 p-3 rounded-lg mb-6">{error}</p>
      )}

      {!loading && !error && requests.length === 0 && (
        <div className="bg-white rounded-xl p-10 text-center shadow">
          <p className="text-gray-500">
            No offer letter requests yet. Start one from a published
            advertisement in “Man power Hiring Requests”.
          </p>
        </div>
      )}

      {!loading && requests.length > 0 && (
        <ListFilterBar
          filters={filters}
          filter={filter}
          onFilter={setFilter}
          search={search}
          onSearch={setSearch}
          placeholder="Search by project, code, candidate, position or status"
          shown={visibleRequests.length}
          total={requests.length}
        />
      )}

      {!loading && requests.length > 0 && visibleRequests.length === 0 && (
        <div className="bg-white rounded-xl p-10 text-center shadow">
          <p className="text-gray-500">No results match your search/filter.</p>
        </div>
      )}

      <div className="space-y-6">
        {visibleRequests.map((request) => {
          // Not submitted yet: just offer to continue it
          if (request.status === "Draft") {
            return (
              <div
                key={request._id}
                className="bg-white rounded-2xl shadow p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <div>
                  <p className="font-semibold text-gray-800">
                    Draft — {request.projectCode}
                  </p>
                  <p className="text-sm text-gray-500">
                    Last saved {new Date(request.updatedAt).toLocaleString()}
                    {request.momDownloadedAt &&
                      ` · MoM downloaded ${formatDate(request.momDownloadedAt)}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/offer-letter-request/${request.recruitmentId}`)
                  }
                  className="px-4 py-2 rounded-lg bg-amber-500 text-white text-sm font-medium hover:bg-amber-600"
                >
                  Continue
                </button>
              </div>
            );
          }

          const form = request.signedPayload || {};
          const badge = getBadge(request);

          // The rejection that sent it back (DRRD or the Dean)
          const rejection = [...(request.history || [])]
            .reverse()
            .find((h) => ["REJECT", "REJECTED"].includes(h.action));

          return (
            <div key={request._id} className="bg-white rounded-2xl shadow p-6">
              <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
                <div>
                  <h2 className="text-xl font-bold text-gray-800">
                    {form.projectTitle}
                  </h2>
                  <p className="text-sm text-gray-500 mt-1">
                    {form.projectCode} · Submitted {formatDate(request.createdAt)}
                  </p>
                  <p className="text-sm font-medium text-blue-700 mt-2">
                    {STAGE_TEXT[request.stage] || request.stage}
                  </p>
                </div>

                <span
                  className={`self-start px-3 py-1 rounded-full text-xs font-medium ${badge.color}`}
                >
                  {badge.text}
                </span>
              </div>

              {/* 7-step progress */}
              <ol
                aria-label="Request progress"
                className="flex flex-wrap gap-2 mt-4"
              >
                {buildSteps(request).map((step, index) => (
                  <li
                    key={`${step.label}-${index}`}
                    aria-current={step.state === "current" ? "step" : undefined}
                    className={`px-3 py-1 rounded-full text-xs font-semibold ${STEP_STYLE[step.state]}`}
                  >
                    {step.state === "done" && "✓ "}
                    {index + 1}. {step.label}
                  </li>
                ))}
              </ol>

              {/* Selected candidates */}
              <div className="mt-5 overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      {[
                        "Name",
                        "Position",
                        "Salary / month",
                        "Duration",
                        "Email",
                        "Contact",
                        ...(request.candidateStatus?.length ? ["Joining"] : []),
                      ].map((h) => (
                        <th key={h} className="text-left font-medium px-3 py-2">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(form.selectedCandidates || []).map((c, i) => {
                      const joining = request.candidateStatus?.[i];

                      return (
                        <tr key={i} className="border-t">
                          <td className="px-3 py-2">{c.name}</td>
                          <td className="px-3 py-2">{c.position}</td>
                          <td className="px-3 py-2">{formatAmount(c.salary)}</td>
                          <td className="px-3 py-2">
                            {c.durationValue} {c.durationUnit}
                          </td>
                          <td className="px-3 py-2">{c.email}</td>
                          <td className="px-3 py-2">{c.contact}</td>
                          {joining && (
                            <td className="px-3 py-2">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${JOINING[joining.status]?.color}`}
                              >
                                {JOINING[joining.status]?.text}
                                {joining.status === "JOINED" &&
                                  ` (${joining.joinedOn})`}
                              </span>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <p className="mt-3 text-sm">
                <span className="font-semibold">Total amount:</span>{" "}
                {formatAmount(request.totalAmount)}
                {request.status === "Completed" &&
                  !holdsFund(request) &&
                  " · deducted from the project fund"}
              </p>

              {/* Fund blocked after the offer letters: R&D deducts what the
                  candidates use and returns the rest to the project */}
              {holdsFund(request) && (
                <OfferFundSummary
                  position={request.fundPosition}
                  note="R&D deducts what each candidate uses and returns the rest to your project fund."
                />
              )}

              {/* R&D fund check */}
              {request.fundCheck && (
                <p
                  className={`mt-1 text-sm ${
                    request.fundCheck.available ? "text-green-700" : "text-red-600"
                  }`}
                >
                  <span className="font-semibold">R&D Fund Check:</span>{" "}
                  {request.fundCheck.available ? "Fund available" : "Fund not available"}
                  {request.fundCheck.remarks && ` - ${request.fundCheck.remarks}`}
                </p>
              )}

              {/* Why it came back */}
              {request.status === "Rejected" && rejection && (
                <p className="mt-2 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                  <span className="font-semibold">
                    Returned by {rejection.role}
                    {rejection.by && ` (${rejection.by})`}:
                  </span>{" "}
                  {rejection.remarks || "No remarks"}
                  <br />
                  You can correct the details and submit a new request from
                  the advertisement.
                </p>
              )}

              {/* Documents */}
              <div className="flex flex-wrap gap-4 mt-4 text-sm">
                {request.momPath && (
                  <a
                    href={request.momPath}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline"
                  >
                    Signed MoM
                  </a>
                )}
                {request.requestLetterPath && (
                  <a
                    href={request.requestLetterPath}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline"
                  >
                    Request Letter
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
