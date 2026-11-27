import { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import ManpowerHiringForm from "./process_forms/ManpowerHiringForms";
import BackButton from "../components/BackButton";
import { axiosInstance } from "../config/api";
import DecisionModal from "../components/DecisionModel";
import {
  NON_DEBITABLE_HEADS,
  getHeadBalances,
  signHeadTransfer,
} from "../utils/fundTransfer";
import {
  inputClass,
  chipClass,
  warnBoxClass,
  errorBoxClass,
  successBoxClass,
  Section,
  Label,
  InfoGrid,
  FormPage,
  FormHeader,
} from "../components/form";

// process option
const processOptions = [
  {
    label: "Purchase of Material Procurement > 1 Lakh",
    value: "purchase_gt_1L",
  },
  {
    label: "Purchase of Material Procurement < 1 Lakh",
    value: "purchase_lt_1L",
  },
  {
    label: "Project Staff recruitment (Man power Hiring)",
    value: "manpower_hiring",
    // Only processes with `available: true` have a working form so far
    available: true,
  },
  { label: "Chair Person", value: "chair_person" },
  { label: "Event Budget Approval", value: "event_budget" },
  { label: "Participants Accommodation Approval", value: "accommodation" },
  { label: "Internship Approval", value: "internship" },
  { label: "TA/DA Approval", value: "tada" },
  { label: "Travel Booking / Cab Requisition", value: "travel" },
  { label: "NOC issue / Attendance", value: "noc_attendance" },
  { label: "Advance taking", value: "advance_take" },
  { label: "Advance Settlement", value: "advance_settlement" },
  { label: "Tenure Extension", value: "tenure_extension" },
  { label: "Direct Purchase", value: "direct_purchase" },
  { label: "Reimbursement", value: "reimbursement" },
  { label: "Event / Workshop Expenses", value: "event_expense" },
];

const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 1 });

export default function FundBookingPage() {
  const { id } = useParams(); // id from route
  const [projectData, setProjectData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [process, setProcess] = useState("");
  const [selectedHead, setSelectedHead] = useState("");

  // R&D signature check: checking | valid | invalid
  const [rndCheck, setRndCheck] = useState("checking");

  // Head-wise transfer form
  const [transfer, setTransfer] = useState({ from: "", to: "", amount: "" });
  const [signingTransfer, setSigningTransfer] = useState(false);
  const [transferring, setTransferring] = useState(false);

  const fetchProject = async () => {
    try {
      const res = await axiosInstance.get(`/api/projects/${id}`);
      setProjectData(res.data);
    } catch (err) {
      console.error(err);
      alert("Unable to fetch project");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) fetchProject();
  }, [id]);

  // Verify that R&D really approved this project before allowing fund booking
  useEffect(() => {
    if (!projectData) return;

    if (
      projectData.piSubmission?.status !== "APPROVED" ||
      !projectData.rndDecision?.signatureRND
    ) {
      return;
    }

    const verify = async () => {
      setRndCheck("checking");
      try {
        const r = await axiosInstance.get(`/api/projects/${id}/verify-rnd`);
        setRndCheck(r.data.verified ? "valid" : "invalid");
      } catch (err) {
        console.error(err);
        setRndCheck("invalid");
      }
    };

    verify();
  }, [projectData, id]);

  if (loading || !projectData)
    return (
      <FormPage>
        <BackButton />
        <p className="text-gray-700">
          {loading ? "Loading..." : "No project found"}
        </p>
      </FormPage>
    );

  const signedPayload = projectData.piSubmission?.signedPayload || {};
  // Amount still available per head: signed by the PI + head-wise
  // transfers - blocked by approved requests - utilised (same as server)
  const headBalances = getHeadBalances(projectData);
  const divisionHeads = Object.fromEntries(
    Object.entries(headBalances).map(([head, b]) => [head, b.available]),
  );

  // ---------- Head-wise transfer ----------
  const transferAmount = Number(transfer.amount) || 0;
  const fromAvailable = divisionHeads[transfer.from] ?? 0;
  const transferError =
    !transfer.from || !transfer.to || !transfer.amount
      ? ""
      : transfer.from === transfer.to
        ? "Choose two different heads"
        : transferAmount <= 0
          ? "Enter an amount greater than 0"
          : transferAmount > fromAvailable
            ? `Only ₹${fmt(fromAvailable)} is free in "${transfer.from}"`
            : "";
  const canTransfer =
    Boolean(transfer.from && transfer.to) && transferAmount > 0 && !transferError;

  const submitTransfer = async ({ privateKeyFile, reason }) => {
    try {
      setTransferring(true);

      const { payload, signature } = await signHeadTransfer({
        privateKeyFile,
        projectId: projectData._id,
        fromHead: transfer.from,
        toHead: transfer.to,
        amount: transferAmount,
        reason,
      });

      const res = await axiosInstance.post(`/api/projects/${id}/transfer`, {
        payload,
        signature,
      });

      alert(`✅ ${res.data.message}`);
      setSigningTransfer(false);
      setTransfer({ from: "", to: "", amount: "" });
      fetchProject();
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || err.message || "Transfer failed");
    } finally {
      setTransferring(false);
    }
  };

  const transferHistory = [...(projectData.fundTransfers || [])].reverse();
  const status = projectData.piSubmission?.status;
  const projectCode = projectData.rndDecision?.signedPayload?.projectCode;

  // Fund booking is only possible for approved projects
  if (status !== "APPROVED") {
    return (
      <FormPage>
        <BackButton />
        <div className="bg-white rounded-2xl border border-[#124559] border-t-[6px] shadow-sm p-8 text-center">
          <h2 className="text-xl sm:text-2xl font-bold text-[#01161e] mb-2">
            Fund booking not available
          </h2>
          <p className="text-gray-600">
            {status === "REJECTED"
              ? "This project registration was rejected by R&D."
              : "This project is still waiting for R&D approval."}
          </p>
        </div>
      </FormPage>
    );
  }

  const rndVerified = rndCheck === "valid";

  return (
    <FormPage>
      <BackButton />
      <FormHeader
        title="Complete the Processes"
        description="Pick a fund head and a process, then fill the process details."
        steps={[
          ["Select Fund Head", "Amount still available"],
          ["Select Process", "What the fund is for"],
          ["Fill the details", "Submit the process form"],
        ]}
      />

      {/* PROJECT */}
      <Section
        title="Project Details"
        description="Approved by R&D"
      >
        {/* R&D signature status */}
        <div
          className={`mb-5 font-semibold ${
            rndCheck === "valid"
              ? successBoxClass
              : rndCheck === "checking"
                ? "rounded-xl border border-gray-200 bg-gray-50 p-3 sm:p-4 text-sm text-gray-600"
                : errorBoxClass
          }`}
        >
          {rndCheck === "valid" &&
            `✔ Approval verified: signed by ${projectData.rndDecision?.signedBy || "R&D"}`}
          {rndCheck === "checking" && "Verifying R&D approval..."}
          {rndCheck === "invalid" &&
            "✖ R&D signature verification FAILED. Fund booking is disabled."}
        </div>

        <InfoGrid
          items={[
            ["Project Code", projectCode || "Not assigned"],
            ["Project Title", signedPayload.title, "sm:col-span-2"],
          ]}
        />
      </Section>

      {/* HEAD-WISE TRANSFER */}
      <Section
        title="Transfer Between Heads"
        description="Move free balance from one head to another. Manpower and Equipment can receive money but cannot give it."
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <Label htmlFor="tr-from">From Head</Label>
            <select
              id="tr-from"
              value={transfer.from}
              onChange={(e) => setTransfer({ ...transfer, from: e.target.value })}
              disabled={!rndVerified}
              className={`${inputClass(false)} disabled:bg-gray-100 disabled:cursor-not-allowed`}
            >
              <option value="">Select Head</option>
              {Object.entries(divisionHeads).map(([key, value]) => {
                const locked = NON_DEBITABLE_HEADS.includes(key);
                return (
                  <option key={key} value={key} disabled={locked}>
                    {key} ( ₹{fmt(value)} ){locked ? " — cannot give" : ""}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <Label htmlFor="tr-to">To Head</Label>
            <select
              id="tr-to"
              value={transfer.to}
              onChange={(e) => setTransfer({ ...transfer, to: e.target.value })}
              disabled={!rndVerified}
              className={`${inputClass(false)} disabled:bg-gray-100 disabled:cursor-not-allowed`}
            >
              <option value="">Select Head</option>
              {Object.entries(divisionHeads)
                .filter(([key]) => key !== transfer.from)
                .map(([key, value]) => (
                  <option key={key} value={key}>
                    {key} ( ₹{fmt(value)} )
                  </option>
                ))}
            </select>
          </div>

          <div>
            <Label htmlFor="tr-amount">Amount (₹)</Label>
            <input
              id="tr-amount"
              type="number"
              min="1"
              value={transfer.amount}
              onChange={(e) => setTransfer({ ...transfer, amount: e.target.value })}
              disabled={!rndVerified}
              className={`${inputClass(Boolean(transferError))} disabled:bg-gray-100 disabled:cursor-not-allowed`}
            />
          </div>
        </div>

        {transferError && (
          <p className={`${errorBoxClass} mt-4`}>{transferError}</p>
        )}

        {canTransfer && (
          <p className="mt-4 text-sm text-gray-600">
            After transfer: <b>{transfer.from}</b> ₹
            {fmt(fromAvailable - transferAmount)} · <b>{transfer.to}</b> ₹
            {fmt((divisionHeads[transfer.to] || 0) + transferAmount)}
          </p>
        )}

        <button
          type="button"
          disabled={!rndVerified || !canTransfer}
          onClick={() => setSigningTransfer(true)}
          className="mt-4 rounded-xl bg-[#124559] px-5 py-2.5 font-semibold text-white hover:bg-[#01161e] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Transfer
        </button>

        {transferHistory.length > 0 && (
          <div className="mt-6">
            <p className="font-semibold text-gray-700 mb-2">Previous Transfers</p>
            <ul className="space-y-1 text-sm">
              {transferHistory.map((t, i) => (
                <li key={i} className="rounded-lg bg-gray-50 px-3 py-2 text-gray-700">
                  ₹{fmt(t.amount)} from <b>{t.fromHead}</b> to <b>{t.toHead}</b>
                  {t.at && ` on ${new Date(t.at).toLocaleDateString()}`}
                  {t.reason && <span className="text-gray-500"> — {t.reason}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <DecisionModal
        open={signingTransfer}
        type="approve"
        title="Sign Head Transfer"
        description={`₹${fmt(transferAmount)} will move from "${transfer.from}" to "${transfer.to}" immediately.`}
        confirmLabel="Sign & Transfer"
        showReason
        requireReason={false}
        reasonLabel="Reason (optional)"
        submitting={transferring}
        onClose={() => setSigningTransfer(false)}
        onConfirm={submitTransfer}
      />

      {/* HEAD + PROCESS */}
      <Section
        title="Fund Head & Process"
        description="Choose where the money comes from and what it is for"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Select Head */}
          <div>
            <Label htmlFor="fb-head">Select Fund Head</Label>

            <select
              id="fb-head"
              value={selectedHead}
              onChange={(e) => setSelectedHead(e.target.value)}
              disabled={!rndVerified}
              className={`${inputClass(false)} disabled:bg-gray-100 disabled:cursor-not-allowed`}
            >
              <option value="">Select Head</option>

              {Object.entries(divisionHeads).map(([key, value]) => (
                <option key={key} value={key}>
                  {key} ( ₹{fmt(value)} )
                </option>
              ))}
            </select>

            {selectedHead && (
              <p className="mt-2">
                <span className={chipClass}>
                  Available Fund: ₹{fmt(divisionHeads[selectedHead])}
                </span>
              </p>
            )}
          </div>

          {/* Select Process */}
          <div>
            <Label htmlFor="fb-process">Select Process</Label>

            <select
              id="fb-process"
              value={process}
              onChange={(e) => setProcess(e.target.value)}
              disabled={!rndVerified}
              className={`${inputClass(false)} disabled:bg-gray-100 disabled:cursor-not-allowed`}
            >
              <option value="">Select Process</option>
              <optgroup label="✅ Available now">
                {processOptions
                  .filter((p) => p.available)
                  .map((p) => (
                    <option key={p.value} value={p.value}>
                      ✓ {p.label}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="🚧 Coming soon">
                {processOptions
                  .filter((p) => !p.available)
                  .map((p) => (
                    <option key={p.value} value={p.value} disabled>
                      {p.label} (coming soon)
                    </option>
                  ))}
              </optgroup>
            </select>

            {/* Make it obvious which process works today */}
            <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-gray-500">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 border border-green-300 px-3 py-1 font-semibold text-green-800">
                <span className="h-2 w-2 rounded-full bg-green-600" />
                Available now:{" "}
                {processOptions
                  .filter((p) => p.available)
                  .map((p) => p.label)
                  .join(", ")}
              </span>
              <span>Other processes are coming soon.</span>
            </p>
          </div>
        </div>

        {rndVerified && process === "manpower_hiring" && !selectedHead && (
          <p className={`${warnBoxClass} mt-4`}>
            Please select a fund head to continue.
          </p>
        )}
      </Section>

      {/* MANPOWER FORM */}
      {rndVerified && process === "manpower_hiring" && selectedHead && (
        <ManpowerHiringForm
          projectData={projectData}
          process={process}
          selectedHead={selectedHead}
          selectedHeadAmount={divisionHeads[selectedHead]}
          refreshProject={fetchProject}
        />
      )}

      {/* OTHER PROCESSES */}
      {rndVerified && process && process !== "manpower_hiring" && (
        <Section>
          <div className="flex items-center justify-center py-6 px-4">
            <div className="rounded-2xl border border-[#aec3b0] bg-[#eef4f1] p-10 text-center max-w-md w-full">
              <h1 className="text-3xl font-bold text-[#124559] mb-4">
                🚧 Coming Soon
              </h1>

              <p className="text-gray-600 text-lg">
                This process module is currently under development.
              </p>

              <p className="text-gray-500 mt-2">Please check back later.</p>
            </div>
          </div>
        </Section>
      )}
    </FormPage>
  );
}
