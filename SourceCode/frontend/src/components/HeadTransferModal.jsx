import { useEffect, useState } from "react";
import { axiosInstance } from "../config/api";
import { getHeadBalances, signHeadTransfer } from "../utils/fundTransfer";

const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 1 });

// PI: move free balance out of one head (fixed: `fromHead`) into another.
// Same signed request and server rules as the Fund Booking page.
export default function HeadTransferModal({ open, project, fromHead, onClose, onDone }) {
  const [toHead, setToHead] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [privateKeyFile, setPrivateKeyFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setToHead("");
      setAmount("");
      setReason("");
      setPrivateKeyFile(null);
      setError("");
    }
  }, [open, fromHead]);

  if (!open || !project || !fromHead) return null;

  const balances = getHeadBalances(project);
  const fromAvailable = balances[fromHead]?.available ?? 0;
  const value = Number(amount) || 0;

  const validate = () => {
    if (!toHead) return "Select the head to transfer to";
    if (!(value > 0)) return "Enter an amount greater than 0";
    if (value > fromAvailable)
      return `Only ₹${fmt(fromAvailable)} is free in "${fromHead}"`;
    if (!privateKeyFile) return "Please upload your private key";
    return "";
  };

  const submit = async () => {
    const msg = validate();
    if (msg) {
      setError(msg);
      return;
    }

    try {
      setSubmitting(true);
      setError("");

      const { payload, signature } = await signHeadTransfer({
        privateKeyFile,
        projectId: project._id,
        fromHead,
        toHead,
        amount: value,
        reason,
      });

      const res = await axiosInstance.post(`/api/projects/${project._id}/transfer`, {
        payload,
        signature,
      });

      alert(`✅ ${res.data.message}`);
      onDone?.();
      onClose();
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.message || err.message || "Transfer failed");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass = "w-full border rounded-xl p-3";

  return (
    <div className="fixed inset-0 bg-black/40 flex justify-center items-center z-50 p-4">
      <div className="bg-white rounded-2xl p-6 w-full max-w-[470px] shadow-2xl max-h-[90vh] overflow-y-auto">
        <h2 className="text-2xl font-bold mb-2">Transfer Between Heads</h2>
        <p className="text-sm text-gray-600 mb-5">
          The money moves immediately once you sign.
        </p>

        <div className="mb-4 rounded-xl bg-gray-50 border p-3 text-sm">
          <p className="text-gray-500">From</p>
          <p className="font-semibold text-gray-800">{fromHead}</p>
          <p className="text-gray-600">
            Available: <b className="text-green-700">₹{fmt(fromAvailable)}</b>
          </p>
        </div>

        <div className="mb-4">
          <label className="font-semibold block mb-2">To Head *</label>
          <select
            value={toHead}
            onChange={(e) => {
              setToHead(e.target.value);
              setError("");
            }}
            className={inputClass}
          >
            <option value="">Select Head</option>
            {Object.entries(balances)
              .filter(([head]) => head !== fromHead)
              .map(([head, b]) => (
                <option key={head} value={head}>
                  {head} ( ₹{fmt(b.available)} )
                </option>
              ))}
          </select>
        </div>

        <div className="mb-4">
          <label className="font-semibold block mb-2">Amount (₹) *</label>
          <input
            type="number"
            min="1"
            max={fromAvailable}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setError("");
            }}
            className={inputClass}
          />
        </div>

        {toHead && value > 0 && value <= fromAvailable && (
          <p className="mb-4 text-sm text-gray-600">
            After transfer: <b>{fromHead}</b> ₹{fmt(fromAvailable - value)} ·{" "}
            <b>{toHead}</b> ₹{fmt((balances[toHead]?.available || 0) + value)}
          </p>
        )}

        <div className="mb-4">
          <label className="font-semibold block mb-2">Reason (optional)</label>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={inputClass}
          />
        </div>

        <div className="mb-5">
          <label className="font-semibold block mb-2">Upload Private Key (.pem) *</label>
          <input
            type="file"
            accept=".pem"
            onChange={(e) => {
              setPrivateKeyFile(e.target.files[0] || null);
              setError("");
            }}
            className={inputClass}
          />
        </div>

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
            className="px-5 py-2 rounded-xl text-white bg-[#124559] hover:bg-[#01161e] disabled:opacity-60"
          >
            {submitting ? "Transferring..." : "Sign & Transfer"}
          </button>
        </div>
      </div>
    </div>
  );
}
