import { useEffect, useState } from "react";
import { axiosInstance } from "../config/api";
import {
  readPem,
  importPrivateKey,
  signData,
  canonicalPayload,
} from "../utils/digitalSignature";
import { summarizeChain } from "../utils/recruitmentWorkflow";
import {
  OFFER_STEPS,
  OFFER_STAGE_STEP,
  OFFER_STAGE_LABELS,
  OFFER_ACTION_LABELS,
  needsOfferAction,
  pendingJoining,
  getOfferDeanDecision,
  offerDurationInMonths,
  offerCandidateAmount,
  holdsFund,
} from "../utils/offerWorkflow";
import DecisionModal from "./DecisionModel";
import OfferFundSummary from "./OfferFundSummary";
import { OfferLetterForm, IssuedOfferLetters } from "./OfferLetterDetails";
import { letterInputsFor, checkLetterInputs } from "../utils/offerLetters";
import PreviousSignaturesCheck from "./PreviousSignaturesCheck";
import SignatureBadge from "./SignatureBadge";
import ListFilterBar from "./ListFilterBar";
import { matchesSearch } from "../utils/listFilter";

// ======================================
// OFFER LETTER REQUESTS (PHASE 2) - shared by the DRRD, R&D and Dean
// dashboards. `role` decides which actions are shown.
// ======================================

const formatAmount = (value) => `₹${Number(value || 0).toLocaleString("en-IN")}`;

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString("en-GB") : "-";

const STEP_STYLE = {
  done: "bg-green-100 text-green-700",
  current: "bg-blue-600 text-white",
  pending: "bg-gray-100 text-gray-500",
  rejected: "bg-red-600 text-white",
};

const CANDIDATE_STATUS = {
  OFFERED: { text: "Offer issued", color: "bg-yellow-100 text-yellow-800" },
  JOINED: { text: "Joined", color: "bg-green-100 text-green-700" },
  NOT_JOINED: { text: "Did not join", color: "bg-red-100 text-red-700" },
};

// Actions of each desk at each stage. `type` approve needs every earlier
// signature verified; reject-type actions need remarks.
const getActions = (offer) => {
  switch (offer.stage) {
    case "DRRD_VERIFICATION":
      return [
        { action: "FORWARD", label: "Forward to R&D", type: "approve" },
        { action: "REJECT", label: "Reject to PI", type: "reject" },
      ];
    case "RND_FUND_CHECK":
      return [
        { action: "FUND_AVAILABLE", label: "Fund Available", type: "approve" },
        { action: "FUND_NOT_AVAILABLE", label: "Fund Not Available", type: "reject" },
      ];
    case "DRRD_REVIEW":
      return [
        { action: "FORWARD", label: "Forward to Dean", type: "approve" },
        { action: "REJECT", label: "Reject to PI", type: "reject" },
      ];
    case "DORD_APPROVAL":
      return [
        { action: "APPROVED", label: "Approve", type: "approve" },
        { action: "REJECTED", label: "Reject", type: "reject" },
      ];
    case "DRRD_DISPATCH":
      return getOfferDeanDecision(offer)?.action === "APPROVED"
        ? [{ action: "SEND_TO_RND", label: "Send to R&D for Offer Letters", type: "approve" }]
        : [{ action: "SEND_TO_PI", label: "Send back to PI", type: "send" }];
    case "RND_ISSUE_OFFER":
      return [
        { action: "OFFERS_ISSUED", label: "Offer Letters Issued", type: "approve" },
      ];
    default:
      return [];
  }
};

const ACTION_DESCRIPTION = {
  FORWARD: "The request will be forwarded to the next desk.",
  REJECT: "The request will be sent back to the PI with your remarks.",
  FUND_NOT_AVAILABLE: "The request goes back to DRRD with your remarks.",
  APPROVED: "Your approval is signed and the request goes to DRRD for dispatch.",
  REJECTED: "Your rejection is signed and the request goes to DRRD to return it to the PI.",
  SEND_TO_RND: "The approved request goes to R&D to issue the offer letters.",
  SEND_TO_PI: "The rejected request is returned to the PI.",
};

const buildSteps = (offer) => {
  if (offer.status === "Rejected") {
    return [
      { label: OFFER_STEPS[0], state: "done" },
      { label: "Sent back to PI", state: "rejected" },
    ];
  }

  const current = OFFER_STAGE_STEP[offer.stage] || 2;

  return OFFER_STEPS.map((label, i) => ({
    label,
    state: i + 1 < current ? "done" : i + 1 === current ? "current" : "pending",
  }));
};

// refreshKey: bumped by the dashboard's Refresh button to reload the list
export default function OfferRequestsPanel({ role, onChange, refreshKey = 0 }) {
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("action");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState(null);

  // Signature chain per request: { [id]: summary } and per step
  const [chainChecks, setChainChecks] = useState({});
  const [stepChecks, setStepChecks] = useState({});

  // Open decision: { offer, action } or a joining mark
  const [decision, setDecision] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [joiningDates, setJoiningDates] = useState({});

  // Offer letters (R&D): next free number of the financial year and what R&D
  // typed per request and candidate: { [offerId]: { [index]: { serial, address } } }
  const [letterNext, setLetterNext] = useState(null);
  const [letterInputs, setLetterInputs] = useState({});

  const setLetterInput = (offerId, index, field, value) =>
    setLetterInputs((prev) => ({
      ...prev,
      [offerId]: {
        ...prev[offerId],
        [index]: { ...prev[offerId]?.[index], [field]: value },
      },
    }));

  const fetchOffers = async () => {
    try {
      setLoading(true);
      setError("");
      const res = await axiosInstance.get(`/api/offers`);
      setOffers(res.data.offers || []);

      if (role === "RND") {
        axiosInstance
          .get("/api/offers/letter-numbers/next")
          .then((r) => setLetterNext(r.data))
          .catch((err) => console.error(err));
      }
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.message || "Failed to load offer letter requests");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOffers();
  }, [refreshKey]);

  // Verify the signature chain of every request (re-run when a step is added)
  const chainKey = offers.map((o) => `${o._id}:${o.history?.length || 0}`).join(",");

  useEffect(() => {
    let cancelled = false;

    Promise.all(
      offers.map(async (offer) => {
        try {
          const res = await axiosInstance.get(`/api/offers/${offer._id}/verify-history`);
          return [offer._id, res.data.results || []];
        } catch (err) {
          return [
            offer._id,
            [{ status: "unverifiable", message: err.response?.data?.message || "Verification failed" }],
          ];
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      setChainChecks(
        Object.fromEntries(entries.map(([id, results]) => [id, summarizeChain(results)])),
      );
      setStepChecks(
        Object.fromEntries(
          entries.map(([id, results]) => [
            id,
            Object.fromEntries(results.filter((r) => r.entryId).map((r) => [r.entryId, r])),
          ]),
        ),
      );
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chainKey]);

  const actionRequired = offers.filter((o) => needsOfferAction(o, role));

  // Status filters: same stages for DRRD, the Dean and R&D
  const STATUS_FILTERS = {
    action: (o) => needsOfferAction(o, role),
    progress: (o) => !["COMPLETED", "SENT_TO_PI"].includes(o.stage),
    issued: (o) => o.stage === "COMPLETED",
    returned: (o) => o.stage === "SENT_TO_PI",
    all: () => true,
  };
  const filterButtons = [
    { key: "action", label: "Action Required", badge: actionRequired.length },
    { key: "progress", label: "In Progress" },
    { key: "issued", label: "Offer Letters Issued" },
    { key: "returned", label: "Sent back to PI" },
    { key: "all", label: "All" },
  ].map((f) => ({ ...f, count: offers.filter(STATUS_FILTERS[f.key]).length }));

  const list = offers.filter(
    (o) =>
      STATUS_FILTERS[filter](o) &&
      matchesSearch(search, [
        o.signedPayload?.projectCode,
        o.signedPayload?.projectTitle,
        o.signedPayload?.piName,
        o.signedPayload?.piDepartment,
        o.signedPayload?.fundHead,
        o.signedPayload?.position,
        OFFER_STAGE_LABELS[o.stage],
        ...(o.signedPayload?.selectedCandidates || []).flatMap((c) => [c.name, c.position, c.email]),
      ]),
  );
  const statusOnly = offers.filter(STATUS_FILTERS[filter]);

  // ---------- Signed decisions ----------
  const submitDecision = async ({ privateKeyFile, reason }) => {
    const { offer, action, candidateIndex } = decision;
    const joining = candidateIndex !== undefined;

    try {
      setSubmitting(true);

      const joinedOn = joining && action === "JOINED" ? joiningDates[`${offer._id}:${candidateIndex}`] : undefined;

      // Issuing: the letter number and address of every candidate are signed too
      const letters =
        action === "OFFERS_ISSUED"
          ? letterInputsFor(offer, letterInputs[offer._id], letterNext?.nextSerial).map((l) => ({
              candidateIndex: l.candidateIndex,
              serial: Number(l.serial),
              address: l.address.trim(),
            }))
          : null;

      const payload = canonicalPayload({
        offerRequestId: offer._id,
        stage: joining ? "JOINING" : offer.stage,
        action,
        ...(joining ? { candidateIndex, ...(joinedOn && { joinedOn }) } : { remarks: reason || "" }),
        ...(letters && { financialYear: letterNext.financialYear, letters }),
        formHash: offer.formHash,
        timestamp: new Date().toISOString(),
      });

      const privateKey = await importPrivateKey(await readPem(privateKeyFile));
      const signature = await signData(privateKey, payload);

      if (joining) {
        await axiosInstance.put(`/api/offers/${offer._id}/joining`, {
          candidateIndex,
          action,
          joinedOn,
          payload,
          signature,
        });
      } else {
        await axiosInstance.put(`/api/offers/${offer._id}/action`, {
          action,
          remarks: reason || "",
          payload,
          signature,
        });
      }

      alert(joining ? "Joining status saved" : "Action recorded");
      setDecision(null);
      await fetchOffers();
      onChange?.();
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || err.message || "Action failed");
    } finally {
      setSubmitting(false);
    }
  };

  const openJoining = (offer, candidateIndex, action) => {
    if (action === "JOINED" && !joiningDates[`${offer._id}:${candidateIndex}`]) {
      alert("Enter the joining date first");
      return;
    }
    setDecision({ offer, action, candidateIndex });
  };

  // ---------- Modal texts ----------
  const modal = (() => {
    if (!decision) return {};

    const { offer, action, candidateIndex } = decision;
    const form = offer.signedPayload || {};

    if (candidateIndex !== undefined) {
      const c = form.selectedCandidates[candidateIndex];
      return {
        title: action === "JOINED" ? "Candidate Joined" : "Candidate Did Not Join",
        type: action === "JOINED" ? "approve" : "reject",
        description:
          action === "JOINED"
            ? `${c.name} joined on ${joiningDates[`${offer._id}:${candidateIndex}`]}.`
            : holdsFund(offer)
              ? `${c.name} did not join. Their ${formatAmount(offerCandidateAmount(c))} stays blocked and can then be returned to the PI from the Fund Release tab.`
              : `${c.name} did not join. ${formatAmount(offerCandidateAmount(c))} will be added back to the project fund.`,
        showReason: false,
        requireReason: false,
      };
    }

    const description =
      action === "FUND_AVAILABLE"
        ? `Confirms that ${formatAmount(offer.totalAmount)} is available for these offers. The request goes back to DRRD.`
        : action === "OFFERS_ISSUED"
          ? `Confirm that the offer letters were emailed to the candidates. ${formatAmount(
              Math.max(Number(offer.phase1Booked) || 0, Number(offer.totalAmount) || 0),
            )} stays blocked. The offer letters get the numbers and addresses you entered and can then be downloaded here. In the Fund Release tab you deduct what each candidate who accepted will use and return the rest to the PI.`
          : ACTION_DESCRIPTION[action];

    const label = getActions(offer).find((a) => a.action === action)?.label;

    return {
      title: label,
      type: ["REJECT", "REJECTED", "FUND_NOT_AVAILABLE", "SEND_TO_PI"].includes(action)
        ? "reject"
        : "approve",
      description,
      showReason: true,
      requireReason: ["REJECT", "REJECTED", "FUND_NOT_AVAILABLE"].includes(action),
    };
  })();

  return (
    <div>
      {/* Filters + search */}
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

      {error && <p className="bg-red-100 text-red-700 p-3 rounded-lg mb-6">{error}</p>}

      {!loading && list.length === 0 && (
        <div className="bg-white rounded-xl p-10 text-center shadow">
          <p className="text-gray-500">
            {search.trim() && statusOnly.length > 0
              ? "No results match your search/filter."
              : filter === "action"
                ? "No offer letter requests need your action."
                : offers.length > 0
                  ? "No results match your search/filter."
                  : "No offer letter requests yet."}
          </p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {list.map((offer) => {
          const form = offer.signedPayload || {};
          const expanded = expandedId === offer._id;
          const chainCheck = chainChecks[offer._id];
          const chainVerified = chainCheck?.status === "valid";
          // Desk actions (joining is marked in the table, the fund is settled
          // in the Fund Release tab)
          const myTurn = needsOfferAction(offer, role) && pendingJoining(offer) === 0;
          const sufficient =
            Number(offer.totalAmount) <= Number(offer.headAvailable) + Number(offer.phase1Booked);
          const showJoining = offer.stage === "COMPLETED";

          return (
            <div key={offer._id} className="bg-white rounded-2xl shadow p-6">
              {/* Header */}
              <div className="flex justify-between items-start gap-3">
                <div>
                  <h2 className="text-xl font-bold text-gray-800">{form.projectTitle}</h2>
                  <p className="text-sm text-gray-500 mt-1">
                    {form.projectCode} · PI: {form.piName} · Submitted{" "}
                    {formatDate(offer.createdAt)}
                  </p>
                  <p className="text-sm font-medium text-blue-700 mt-2">
                    {OFFER_STAGE_LABELS[offer.stage] || offer.stage}
                  </p>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap ${
                    offer.status === "Completed"
                      ? "bg-green-100 text-green-700"
                      : offer.status === "Rejected"
                        ? "bg-red-100 text-red-700"
                        : "bg-yellow-100 text-yellow-700"
                  }`}
                >
                  {offer.status === "Pending" ? "In Progress" : offer.status}
                </span>
              </div>

              {/* Amounts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-4 text-sm">
                <div className="rounded-lg bg-gray-50 p-2">
                  <p className="text-xs text-gray-500">Approved in phase 1</p>
                  <p className="font-semibold">{formatAmount(offer.approvedAmount)}</p>
                </div>
                <div className="rounded-lg bg-blue-50 p-2">
                  <p className="text-xs text-gray-500">Offers total</p>
                  <p className="font-semibold text-blue-700">{formatAmount(offer.totalAmount)}</p>
                </div>
              </div>

              {/* Selected candidates (+ joining after the offers) */}
              <div className="mt-4 overflow-x-auto rounded-lg border">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50 text-gray-500">
                    <tr>
                      {["Name", "Position", "Salary × Duration", "Amount", "Contact"].map((h) => (
                        <th key={h} className="text-left font-medium px-2 py-1.5">{h}</th>
                      ))}
                      {showJoining && <th className="text-left font-medium px-2 py-1.5">Joining</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {(form.selectedCandidates || []).map((c, index) => {
                      const status = offer.candidateStatus?.[index];
                      const dateKey = `${offer._id}:${index}`;

                      return (
                        <tr key={index} className="border-t align-top">
                          <td className="px-2 py-1.5 font-medium">{c.name}</td>
                          <td className="px-2 py-1.5">{c.position}</td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {formatAmount(c.salary)} × {Number(offerDurationInMonths(c).toFixed(2))} months
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            {formatAmount(offerCandidateAmount(c))}
                          </td>
                          <td className="px-2 py-1.5">
                            {c.email}
                            <br />
                            {c.contact}
                          </td>
                          {showJoining && (
                            <td className="px-2 py-1.5">
                              {status && (
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-full font-medium ${CANDIDATE_STATUS[status.status]?.color}`}
                                >
                                  {CANDIDATE_STATUS[status.status]?.text}
                                  {status.status === "JOINED" && ` (${status.joinedOn})`}
                                </span>
                              )}

                              {/* R&D marks who joined */}
                              {role === "RND" && status?.status === "OFFERED" && (
                                <div className="mt-1 space-y-1">
                                  <input
                                    type="date"
                                    aria-label={`Joining date of ${c.name}`}
                                    value={joiningDates[dateKey] || ""}
                                    onChange={(e) =>
                                      setJoiningDates((prev) => ({
                                        ...prev,
                                        [dateKey]: e.target.value,
                                      }))
                                    }
                                    className="border rounded px-1 py-0.5"
                                  />
                                  <div className="flex gap-1">
                                    <button
                                      type="button"
                                      onClick={() => openJoining(offer, index, "JOINED")}
                                      className="px-2 py-0.5 rounded bg-green-600 text-white"
                                    >
                                      Joined
                                    </button>
                                    {offer.fundPosition?.candidates?.[index]?.deducted == null && (
                                      <button
                                        type="button"
                                        onClick={() => openJoining(offer, index, "NOT_JOINED")}
                                        className="px-2 py-0.5 rounded bg-red-600 text-white"
                                      >
                                        Did not join
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* R&D: download the issued offer letters */}
              {role === "RND" && offer.stage === "COMPLETED" && <IssuedOfferLetters offer={offer} />}

              {/* R&D fund check result */}
              {offer.fundCheck && (
                <p
                  className={`mt-3 text-sm ${
                    offer.fundCheck.available ? "text-green-700" : "text-red-600"
                  }`}
                >
                  <span className="font-semibold">R&D Fund Check:</span>{" "}
                  {offer.fundCheck.available ? "Fund available" : "Fund not available"}
                  {offer.fundCheck.remarks && ` - ${offer.fundCheck.remarks}`}
                </p>
              )}

              {/* Older requests: money moved when the offers were issued */}
              {offer.status === "Completed" && !holdsFund(offer) && offer.fundDeducted != null && (
                <p className="mt-2 text-sm text-purple-700">
                  <span className="font-semibold">Deducted:</span>{" "}
                  {formatAmount(offer.fundDeducted)}
                  {offer.phase1Released > 0 &&
                    ` (advertisement booking of ${formatAmount(offer.phase1Released)} released)`}
                </p>
              )}

              {/* Fund held after the offer letters, settled by R&D */}
              {holdsFund(offer) && (
                <OfferFundSummary
                  position={offer.fundPosition}
                  note={
                    role === "RND"
                      ? "Deduct each candidate's amount and return the rest to the PI in the Fund Release tab."
                      : "R&D deducts what the candidates use and returns the rest to the PI."
                  }
                />
              )}

              {/* Documents (phase 1 papers - Dean's prior approval and the
                  advertisement - are not shown here in phase 2) */}
              <div className="flex flex-wrap gap-4 mt-4 text-sm">
                {[
                  ["Signed MoM", offer.momPath],
                  ["Request Letter", offer.requestLetterPath],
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

              {/* Signature chain + actions */}
              {myTurn && (
                <div className="mt-4">
                  <PreviousSignaturesCheck check={chainCheck} />

                  {offer.stage === "RND_FUND_CHECK" && (
                    <p className={`text-sm mt-2 ${sufficient ? "text-green-700" : "text-red-600"}`}>
                      <span className="font-semibold">Available for these offers:</span>{" "}
                      {formatAmount(Number(offer.headAvailable) + Number(offer.phase1Booked))}
                      {offer.phase1Booked > 0 &&
                        ` (incl. advertisement booking ${formatAmount(offer.phase1Booked)})`}
                      {!sufficient && " — insufficient"}
                    </p>
                  )}

                  {/* R&D: letter number + address of each offer letter */}
                  {role === "RND" && offer.stage === "RND_ISSUE_OFFER" && letterNext && (
                    <OfferLetterForm
                      offer={offer}
                      prefix={letterNext.prefix}
                      letters={letterInputsFor(offer, letterInputs[offer._id], letterNext.nextSerial)}
                      onChange={(index, field, value) =>
                        setLetterInput(offer._id, index, field, value)
                      }
                    />
                  )}

                  <div className="flex flex-wrap gap-3 mt-4">
                    {getActions(offer).map((item) => {
                      // Approve-type actions need the earlier signatures
                      // verified (and, for R&D, the fund)
                      const disabled =
                        item.type === "approve" &&
                        (!chainVerified ||
                          (item.action === "FUND_AVAILABLE" && !sufficient) ||
                          (offer.stage === "DRRD_REVIEW" &&
                            item.action === "FORWARD" &&
                            !offer.fundCheck?.available));

                      return (
                        <button
                          key={item.action}
                          disabled={disabled}
                          onClick={() => {
                            // Every offer letter needs its number and address first
                            if (item.action === "OFFERS_ISSUED") {
                              if (!letterNext) return alert("Loading the letter numbers. Try again in a moment.");
                              const problem = checkLetterInputs(
                                offer,
                                letterInputsFor(offer, letterInputs[offer._id], letterNext.nextSerial),
                              );
                              if (problem) return alert(problem);
                            }
                            setDecision({ offer, action: item.action });
                          }}
                          className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium text-white transition ${
                            disabled
                              ? "bg-gray-300 cursor-not-allowed"
                              : item.type === "reject"
                                ? "bg-red-600 hover:bg-red-700"
                                : item.type === "send"
                                  ? "bg-gray-700 hover:bg-gray-800"
                                  : "bg-green-600 hover:bg-green-700"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Progress + signed history */}
              <button
                onClick={() => setExpandedId(expanded ? null : offer._id)}
                className="btn-primary mt-4 w-full"
              >
                {expanded ? "Hide Workflow" : "View Workflow"}
              </button>

              {expanded && (
                <div className="mt-4 border-t pt-4 text-sm">
                  <ol className="flex flex-wrap gap-2">
                    {buildSteps(offer).map((step, index) => (
                      <li
                        key={`${step.label}-${index}`}
                        className={`px-3 py-1 rounded-full text-xs font-semibold ${STEP_STYLE[step.state]}`}
                      >
                        {step.state === "done" && "✓ "}
                        {index + 1}. {step.label}
                      </li>
                    ))}
                  </ol>

                  <ul className="mt-4 space-y-2">
                    {(offer.history || []).map((entry) => {
                      const result = stepChecks[offer._id]?.[entry._id];

                      return (
                        <li key={entry._id} className="border-l-4 border-blue-200 pl-3">
                          <p>
                            <span className="font-semibold">{entry.role}</span>
                            {entry.by && ` (${entry.by})`}:{" "}
                            {OFFER_ACTION_LABELS[entry.action] || entry.action}
                            <span className="text-gray-400">
                              {" "}· {new Date(entry.at).toLocaleString()}
                            </span>
                          </p>
                          <SignatureBadge result={result} loading={!stepChecks[offer._id]} />
                          {entry.remarks && (
                            <p className="text-gray-600">Remarks: {entry.remarks}</p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <DecisionModal
        open={Boolean(decision)}
        type={modal.type}
        title={modal.title}
        description={modal.description}
        confirmLabel={modal.title}
        showReason={modal.showReason}
        reasonLabel="Remarks"
        requireReason={modal.requireReason}
        submitting={submitting}
        onClose={() => setDecision(null)}
        onConfirm={submitDecision}
      />
    </div>
  );
}
