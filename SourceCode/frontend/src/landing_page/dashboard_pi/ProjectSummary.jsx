import { saveFile } from "../../utils/downloadFile";
import { useNavigate, useParams } from "react-router-dom";
import { useEffect, useState } from "react";
import BackButton from "../../components/BackButton";
import { axiosInstance } from "../../config/api";
import DecisionModal from "../../components/DecisionModel";
import signedBadge from "../../../assets/signed-badge.png";
import {
  readPem,
  importPrivateKey,
  signData,
  canonicalPayload,
  sha256Hex,
} from "../../utils/digitalSignature";
import { getProjectData } from "../../utils/projectData";
import { getHeadBalances, NON_DEBITABLE_HEADS } from "../../utils/fundTransfer";
import HeadTransferModal from "../../components/HeadTransferModal";
import {
  ACTIVITY_TEXT,
  fundActivityFromOffers,
  moneyBackByHead,
} from "../../utils/rndFundActivity";

// Banner showing the result of a signature check
const SigBanner = ({ state, label }) => {
  const styles = {
    checking: "bg-gray-100 border-gray-300 text-gray-600",
    valid: "bg-green-50 border-green-300 text-green-700",
    invalid: "bg-red-50 border-red-300 text-red-700",
  };
  const text = {
    checking: `Verifying ${label}...`,
    valid: `✔ ${label} verified`,
    invalid: `✖ ${label} verification FAILED`,
  };
  return (
    <div className={`mb-4 p-3 rounded-lg border font-semibold ${styles[state]}`}>
      {text[state]}
    </div>
  );
};

const sigText = (state) =>
  state === "valid"
    ? "Verified Signature"
    : state === "checking"
      ? "Verifying..."
      : "Signature verification failed";

const sigBoxStyle = (state) =>
  state === "valid"
    ? "bg-green-50 border-green-300 text-green-700"
    : state === "checking"
      ? "bg-gray-50 border-gray-300 text-gray-600"
      : "bg-red-50 border-red-300 text-red-700";

// R&D's signed payload (string or object) -> object
// Project code and rejection reason live ONLY inside this payload
const getRndPayload = (project) => {
  const p = project?.rndDecision?.signedPayload;
  if (!p) return null;
  try {
    return typeof p === "string" ? JSON.parse(p) : p;
  } catch {
    return null;
  }
};

export default function ProjectSummary() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const role = localStorage.getItem("role");

  const [generatingCode, setGeneratingCode] = useState(false);
  // { projectCode, year, department, sequenceNumber } - kept in state, signed on approve
  const [generated, setGenerated] = useState(null);

  const [showApproveModal, setShowApproveModal] = useState(false);
  const [showRejectModal, setShowRejectModal] = useState(false);

  const [selectedProject, setSelectedProject] = useState(null);

  // Signature checks: checking | valid | invalid
  const [piCheck, setPiCheck] = useState("checking");
  const [rndCheck, setRndCheck] = useState(null); // null when no R&D decision yet
  const [rndSignedBy, setRndSignedBy] = useState("");

  // PI: head whose "Transfer" button was clicked (opens the transfer popup)
  const [transferFrom, setTransferFrom] = useState(null);

  // Offer letter requests of this project: what R&D deducted / returned
  const [projectOffers, setProjectOffers] = useState([]);

  const fetchProject = async () => {
    try {
      const res = await axiosInstance.get(`/api/projects/${id}`, {});
      setProject(res.data);
    } catch (err) {
      alert("Unable to fetch project");
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) fetchProject();
  }, [id]);

  // R&D fund activity (deducted / returned / refunded) for this project
  const fetchProjectOffers = async () => {
    try {
      const res =
        role === "PI"
          ? await axiosInstance.get("/api/offers/my")
          : await axiosInstance.get("/api/offers");
      setProjectOffers(res.data.requests || res.data.offers || []);
    } catch (err) {
      // the head balances are still right; only the activity list is missing
      console.error(err);
    }
  };

  useEffect(() => {
    if (["PI", "RND"].includes(role)) fetchProjectOffers();
  }, [id, role]);

  // Run signature verification once the project is loaded
  useEffect(() => {
    if (!project) return;

    const runChecks = async () => {
      // 1) PI signature (public key comes from the users collection on the server)
      setPiCheck("checking");
      try {
        const r = await axiosInstance.get(`/api/projects/${id}/verify-pi`);
        setPiCheck(r.data.verified ? "valid" : "invalid");
      } catch (err) {
        console.error(err);
        setPiCheck("invalid");
      }

      // 2) R&D signature, only if R&D has already decided
      if (project.rndDecision?.signatureRND) {
        setRndCheck("checking");
        try {
          const r = await axiosInstance.get(`/api/projects/${id}/verify-rnd`);
          setRndCheck(r.data.verified ? "valid" : "invalid");
          setRndSignedBy(r.data.signedBy || "");
        } catch (err) {
          console.error(err);
          setRndCheck("invalid");
        }
      } else {
        setRndCheck(null);
      }
    };

    runChecks();
  }, [project?._id, project?.rndDecision?.signatureRND, id]);

  if (loading || !project)
    return (
      <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6 md:p-10">
        <BackButton />
        <p className="text-gray-700">
          {loading ? "Loading..." : "No project found"}
        </p>
      </div>
    );

  const projectData = getProjectData(project);
  const rndPayload = getRndPayload(project);

  // PI can transfer only on an approved project whose R&D approval verifies
  const canTransfer =
    role === "PI" &&
    project.piSubmission?.status === "APPROVED" &&
    rndCheck === "valid";
  const transferHistory = [...(project.fundTransfers || [])].reverse();

  // What R&D did with this project's offer letter funds
  const fundActivity = fundActivityFromOffers(projectOffers, rndPayload?.projectCode);
  const backByHead = moneyBackByHead(fundActivity);

  // Open File with Tamper Detection
  const openFile = async () => {
    try {
      const res = await axiosInstance.get(`/api/files/${project._id}`, {
        responseType: "blob",
      });

      saveFile(
        res.data,
        `Sanction-Order-${rndPayload?.projectCode || project.piSubmission?.signedPayload?.title || "project"}`,
      );
    } catch (err) {
      if (err.response?.status === 400) {
        alert("⚠ FILE INTEGRITY COMPROMISED!");
      } else {
        alert(err.response?.data?.message || "Something went wrong");
      }
    }
  };

  // Fetch next sequence from the server and build the code here.
  // Nothing is saved to the DB; the code is only signed when R&D approves.
  const handleGenerateCode = async () => {
    try {
      setGeneratingCode(true);
      const res = await axiosInstance.get(
        `/api/projects/${project._id}/next-sequence`,
      );
      const { year, department, sequenceNumber } = res.data;
      const projectCode = `${year}/${department}/${String(sequenceNumber).padStart(4, "0")}`;
      setGenerated({ projectCode, year, department, sequenceNumber });
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || "Failed to generate code");
    } finally {
      setGeneratingCode(false);
    }
  };

  const approveProject = async (project, privateKeyFile) => {
    try {
      if (!generated) {
        alert("Generate the project code first");
        return;
      }

      // Bind R&D's signature to the exact PI signature being approved
      const piSignatureHash = await sha256Hex(project.piSubmission.signaturePI);

      const payload = canonicalPayload({
        projectId: project._id,
        action: "APPROVED",
        projectCode: generated.projectCode,
        year: generated.year,
        department: generated.department,
        sequenceNumber: generated.sequenceNumber,
        piSignatureHash,
        signedBy: "RND",
        timestamp: new Date().toISOString(),
      });

      const pem = await readPem(privateKeyFile);

      const privateKey = await importPrivateKey(pem);

      const signature = await signData(privateKey, payload);

      await axiosInstance.patch(`/api/projects/${project._id}/approve`, {
        payload,
        signature,
      });

      alert("Project Approved");

      setShowApproveModal(false);
      navigate("/rnd-dashboard");
    } catch (err) {
      console.error(err);
      if (err.response?.status === 409) {
        // Code is outdated (someone else took it), generate again
        setGenerated(null);
        setShowApproveModal(false);
      }
      alert(err.response?.data?.message || "Approval failed");
    }
  };

  const rejectProject = async (project, privateKeyFile, reason) => {
    try {
      const piSignatureHash = await sha256Hex(project.piSubmission.signaturePI);

      const payload = canonicalPayload({
        projectId: project._id,
        action: "REJECTED",
        reason,
        piSignatureHash,
        signedBy: "RND",
        timestamp: new Date().toISOString(),
      });

      const pem = await readPem(privateKeyFile);

      const privateKey = await importPrivateKey(pem);

      const signature = await signData(privateKey, payload);

      await axiosInstance.patch(`/api/projects/${project._id}/reject`, {
        payload,
        signature,
      });

      alert("Project Rejected");

      setShowRejectModal(false);

      navigate("/rnd-dashboard");
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || "Rejection failed");
    }
  };

  return (
    <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6 md:p-10">
      <BackButton />
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 mb-6 md:mb-8">
        <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-gray-800">
          Project Summary
        </h1>
      </div>

      {/* SIGNATURE STATUS */}
      <SigBanner state={piCheck} label="PI digital signature" />
      {rndCheck && <SigBanner state={rndCheck} label="R&D digital signature" />}

      {/* BASIC INFO */}
      <div className="bg-white rounded-2xl shadow p-4 sm:p-6 md:p-8 mb-6 md:mb-8">
        <h2 className="text-xl font-semibold text-gray-700 mb-4">
          Basic Information
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-gray-700">
          <p>
            <span className="font-semibold">Title:</span> {projectData.title}
          </p>
          {project.piSubmission?.status === "APPROVED" &&
            rndPayload?.projectCode && (
              <p>
                <span className="font-semibold">Project Code:</span>{" "}
                {rndPayload.projectCode}
              </p>
            )}
          <p>
            <span className="font-semibold">Bank Transaction ID:</span>{" "}
            {projectData.bankTransactionId}
          </p>
          <p>
            <span className="font-semibold">Department:</span>{" "}
            {projectData.department}
          </p>
          <p>
            <span className="font-semibold">PI Name:</span>{" "}
            {projectData.piName}
          </p>
          <p>
            <span className="font-semibold">Total Fund Received:</span> ₹
            {projectData.totalFundReceived}
          </p>
          <p>
            <span className="font-semibold">Bifurcation Year:</span>{" "}
            {projectData.bifurcationYear ?? projectData.year}
          </p>
        </div>
      </div>

      {/* DIVISION HEADS */}
      <div className="bg-white rounded-2xl shadow p-4 sm:p-6 md:p-8 mb-6 md:mb-8">
        <h2 className="text-xl font-semibold text-gray-700 mb-4">
          Head-wise Fund Allocation
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-6">
          {Object.entries(projectData.divisionHeads || {}).map(
            ([key, value]) => {
              // Total = amount the PI signed (never changed) + head-wise
              // transfers. Blocked, utilised and transfers are kept
              // separately on the project, so the signed data and its
              // verification are not affected.
              const balance = getHeadBalances(project)[key];
              const total = balance ? balance.sanctioned : Number(value) || 0;
              const transferred = balance?.transferred || 0;
              const blocked = Number(project?.blockedFunds?.[key]) || 0;
              const utilised = Number(project?.utilisedFunds?.[key]) || 0;
              const left = balance ? balance.available : total - blocked - utilised;
              // already part of "Available": shown so the PI sees where it came from
              const back = backByHead[key] || 0;

              return (
                <div
                  key={key}
                  className="border rounded-xl p-4 bg-gray-50 hover:shadow transition"
                >
                  <p className="text-gray-600 font-medium">{key}</p>

                  <div className="mt-2 space-y-1 text-sm">
                    <p className="flex justify-between gap-2">
                      <span className="text-gray-500">Total Sanctioned </span>
                      <span className="font-semibold text-gray-800">
                        ₹{total.toLocaleString()}
                      </span>
                    </p>
                    {transferred !== 0 && (
                      <p className="flex justify-between gap-2">
                        <span className="text-gray-500">
                          {transferred > 0 ? "Transferred in" : "Transferred out"}
                        </span>
                        <span
                          className={`font-semibold ${transferred > 0 ? "text-blue-700" : "text-purple-700"}`}
                        >
                          {transferred > 0 ? "+" : "−"}₹
                          {Math.abs(transferred).toLocaleString()}
                        </span>
                      </p>
                    )}
                    <p className="flex justify-between gap-2">
                      <span className="text-gray-500">Blocked</span>
                      <span className="font-semibold text-orange-600">
                        ₹{blocked.toLocaleString()}
                      </span>
                    </p>
                    <p className="flex justify-between gap-2">
                      <span className="text-gray-500">Utilised</span>
                      <span className="font-semibold text-purple-700">
                        ₹{utilised.toLocaleString()}
                      </span>
                    </p>
                    {back > 0 && (
                      <p className="flex justify-between gap-2">
                        <span className="text-gray-500">Returned by R&D</span>
                        <span className="font-semibold text-green-700">
                          +₹{back.toLocaleString()}
                        </span>
                      </p>
                    )}
                    <p className="flex justify-between gap-2 border-t pt-1">
                      <span className="text-gray-500">Available Amount</span>
                      <span
                        className={`text-lg font-bold ${
                          left < 0 ? "text-red-600" : "text-green-700"
                        }`}
                      >
                        ₹{left.toLocaleString()}
                      </span>
                    </p>
                  </div>

                  {canTransfer &&
                    (NON_DEBITABLE_HEADS.includes(key) ? (
                      <p className="mt-3 text-xs text-gray-500">
                        Can receive transfers, cannot give.
                      </p>
                    ) : (
                      <button
                        type="button"
                        disabled={left <= 0}
                        onClick={() => setTransferFrom(key)}
                        className="mt-3 w-full rounded-lg bg-[#124559] px-3 py-2 text-sm font-semibold text-white hover:bg-[#01161e] disabled:cursor-not-allowed disabled:opacity-50"
                        title={left <= 0 ? "No free balance to transfer" : ""}
                      >
                        ⇄ Transfer
                      </button>
                    ))}
                </div>
              );
            },
          )}
        </div>

        <p className="mt-4 text-xs text-gray-500">
          Available = Total Sanctioned − Blocked − Utilised. Money R&D returns is
          taken off Blocked or Utilised, so it shows up in Available straight away.
        </p>

        {/* What R&D did with the offer letter funds of this project */}
        {fundActivity.length > 0 && (
          <div className="mt-6">
            <p className="font-semibold text-gray-700 mb-2">R&D Fund Activity</p>
            <ul className="space-y-1 text-sm">
              {fundActivity.map((e) => {
                const t = ACTIVITY_TEXT[e.type];
                return (
                  <li
                    key={e.key}
                    className="rounded-lg bg-gray-50 px-3 py-2 text-gray-700 flex flex-wrap justify-between gap-2"
                  >
                    <span>
                      <span className={`font-semibold ${t?.color}`}>{t?.label}</span>
                      {" · "}
                      {e.fundHead}
                      {e.candidateName && ` · ${e.candidateName}`}
                      {e.remarks && <span className="text-gray-500"> — {e.remarks}</span>}
                    </span>
                    <span className="whitespace-nowrap">
                      <span className={`font-semibold ${t?.color}`}>
                        {t?.sign}₹{e.amount.toLocaleString()}
                      </span>{" "}
                      <span className="text-gray-500">
                        {new Date(e.at).toLocaleDateString()}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {role === "PI" && transferHistory.length > 0 && (
          <div className="mt-6">
            <p className="font-semibold text-gray-700 mb-2">Previous Transfers</p>
            <ul className="space-y-1 text-sm">
              {transferHistory.map((t, i) => (
                <li key={i} className="rounded-lg bg-gray-50 px-3 py-2 text-gray-700">
                  ₹{Number(t.amount || 0).toLocaleString()} from <b>{t.fromHead}</b> to{" "}
                  <b>{t.toHead}</b>
                  {t.at && ` on ${new Date(t.at).toLocaleDateString()}`}
                  {t.reason && <span className="text-gray-500"> — {t.reason}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <HeadTransferModal
        open={Boolean(transferFrom)}
        project={project}
        fromHead={transferFrom}
        onClose={() => setTransferFrom(null)}
        onDone={fetchProject}
      />

      {/* Attachment */}
      <div className="mt-6">
        <h3 className="text-lg font-semibold text-gray-800 mb-2">
          Attached Document
        </h3>

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-gray-100 p-4 rounded-lg border">
          <div>
            <p className="text-gray-700 font-medium">
              {project.piSubmission?.attachmentOriginalName}
            </p>
            <p className="text-sm text-gray-500">Uploaded</p>
          </div>

          <div className="flex gap-3">
            {/* View */}
            <a onClick={openFile} className="btn-primary cursor-pointer">
              View Sanction Order
            </a>
          </div>
        </div>
      </div>

      {/* FOOTER: R&D signature badge (shown to PI once R&D has decided) */}
      {role !== "RND" && project.rndDecision?.signatureRND && (
        <div
          className={`flex items-center border mt-6 rounded-lg shadow-sm ${sigBoxStyle(
            rndCheck,
          )}`}
        >
          <img
            src={signedBadge}
            alt="Signed Badge"
            className="h-20 object-contain"
          />
          <div className="text-sm">
            <p className="font-semibold">
              Signed by: <span className="font-medium">{rndSignedBy}</span>
            </p>
            <p className="text-xs">{sigText(rndCheck)}</p>
          </div>
        </div>
      )}

      {/* FOOTER: PI signature badge */}
      <div
        className={`flex items-center border mt-6 rounded-lg shadow-sm ${sigBoxStyle(
          piCheck,
        )}`}
      >
        <img
            src={signedBadge}
          alt="Signed Badge"
          className="h-20 object-contain"
        />
        <div className="text-sm">
          <p className="font-semibold">
            Submitted by:{" "}
            <span className="font-medium">{projectData.piName}</span>
          </p>
          <p className="text-xs">{sigText(piCheck)}</p>
        </div>
      </div>

      {role === "RND" && (
        <div className="mt-8 bg-white rounded-xl shadow p-6">
          <h2 className="text-xl font-semibold mb-5">R&D Verification</h2>

          {project.piSubmission?.status === "PENDING" && (
            <>
              {piCheck === "invalid" && (
                <p className="mb-4 text-red-700 font-medium">
                  The PI signature could not be verified, so this project
                  cannot be approved or rejected.
                </p>
              )}

              {/* Code Gen */}
              <div className="mb-4 flex flex-wrap items-center gap-4">
                <button
                  disabled={piCheck !== "valid" || generatingCode}
                  onClick={handleGenerateCode}
                  className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {generatingCode
                    ? "Generating..."
                    : generated
                      ? "↻ Regenerate Code"
                      : "⚙ Generate Project Code"}
                </button>

                {generated ? (
                  <p className="text-gray-700">
                    Project Code: <strong>{generated.projectCode}</strong>
                  </p>
                ) : (
                  <p className="text-sm text-gray-500">
                    Generate a project code before approving.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-4 mt-6">
                <button
                  disabled={piCheck !== "valid" || !generated}
                  onClick={() => {
                    setSelectedProject(project);
                    setShowApproveModal(true);
                  }}
                  className="px-8 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-semibold shadow transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  ✓ Approve Project
                </button>
                <button
                  disabled={piCheck !== "valid"}
                  onClick={() => {
                    setSelectedProject(project);
                    setShowRejectModal(true);
                  }}
                  className="px-8 py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-semibold shadow transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  ✕ Reject Project
                </button>
              </div>

              <DecisionModal
                open={showApproveModal}
                type="approve"
                title="Approve Project Registration"
                description="Upload R&D signing key"
                requirePdf={false}
                onClose={() => setShowApproveModal(false)}
                onConfirm={({ privateKeyFile }) =>
                  approveProject(selectedProject, privateKeyFile)
                }
              />
              <DecisionModal
                open={showRejectModal}
                type="reject"
                title="Reject Project Registration"
                description="Digitally reject this project"
                onClose={() => setShowRejectModal(false)}
                onConfirm={({ privateKeyFile, reason }) =>
                  rejectProject(selectedProject, privateKeyFile, reason)
                }
              />
            </>
          )}

          {project.piSubmission?.status === "APPROVED" && (
            <div className="bg-green-100 p-4 rounded-lg">
              <h3 className="text-green-700 font-bold">✅ Project Approved</h3>

              <p className="mt-2">
                Project Code: <strong>{rndPayload?.projectCode}</strong>
              </p>
            </div>
          )}

          {project.piSubmission?.status === "REJECTED" && (
            <div className="bg-red-100 p-4 rounded-lg">
              <h3 className="text-red-700 font-bold">❌ Project Rejected</h3>

              <p className="mt-2">Reason: {rndPayload?.reason}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
