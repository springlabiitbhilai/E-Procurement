import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import BackButton from "../../components/BackButton";
import {
  inputClass,
  readOnlyClass,
  primaryBtn,
  fileInputClass,
  infoBoxClass,
  errorBoxClass,
  Section,
  Label,
  FormPage,
  FormHeader,
  SubmitBar,
} from "../../components/form";
import { jwtDecode } from "jwt-decode";
import {
  readPem,
  importPrivateKey,
  signData,
  hashPdf,
  canonicalPayload,
} from "../../utils/digitalSignature";
import { API_URL, axiosInstance } from "../../config/api";

export default function ProjectRegistrationForm() {
  const token = localStorage.getItem("token");
  const user = jwtDecode(token);

  const navigate = useNavigate();
  const [formData, setFormData] = useState({
    title: "",
    piName: "",
    department: "",
    piEmpId: "",
    totalFundReceived: "",
    bankTransactionId: "",
    bifurcationYear: "",
    divisionHeads: {
      "Manpower (including Interns)": "",
      Equipment: "",
      "Consumables/Contingency/Travel": "",
      "Bootcamps/Events": "",
      Overhead: "",
    },
    attachment: null,
    privateKeyFile: null,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  useEffect(() => {
    setFormData((prev) => ({
      ...prev,
      piName: user.fullName,
      piEmpId: user.employeeId,
      department: user.department,
    }));
  }, []);

  function handleChange(e) {
    const { name, value } = e.target;
    if (Object.prototype.hasOwnProperty.call(formData.divisionHeads, name)) {
      setFormData({
        ...formData,
        divisionHeads: { ...formData.divisionHeads, [name]: Number(value) },
      });
    } else {
      setFormData({ ...formData, [name]: value });
    }
  }

  function handleFileChange(e) {
    setFormData({ ...formData, attachment: e.target.files[0] });
  }

  function handleKeyFileChange(e) {
    setFormData({ ...formData, privateKeyFile: e.target.files[0] });
  }

  const totalAllocated = Object.values(formData.divisionHeads).reduce(
    (sum, value) => sum + Number(value || 0),
    0,
  );

  const remainingAmount =
    Number(formData.totalFundReceived || 0) - totalAllocated;

  const isExceeded = remainingAmount < 0;

  // Handle Submit
  async function handleSubmit(e) {
    e.preventDefault();

    if (isSubmitting) return;

    if (!formData.privateKeyFile) {
      alert("Upload private key");
      return;
    }
    if (!formData.attachment) {
      alert("Upload PDF");
      return;
    }
    setIsSubmitting(true);
    setSubmitError("");

    try {
      const pdfHash = await hashPdf(formData.attachment);

      const payload = canonicalPayload({
        title: formData.title,
        piName: user.fullName,
        piEmpId: user.employeeId,
        department: user.department,
        totalFundReceived: formData.totalFundReceived,
        bankTransactionId: formData.bankTransactionId,
        bifurcationYear: formData.bifurcationYear,
        divisionHeads: formData.divisionHeads,
        pdfHash: pdfHash,
        role: "PI",
        timestamp: new Date().toISOString(),
      });

      const pem = await readPem(formData.privateKeyFile);
      const privateKey = await importPrivateKey(pem);
      const signature = await signData(privateKey, payload);

      // sending data to backend
      const sendData = new FormData();
      sendData.append("formData", JSON.stringify(payload));
      sendData.append("signature", signature);
      sendData.append("attachment", formData.attachment);

      await axiosInstance.post(`/api/projects`, sendData, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "multipart/form-data",
        },
      });

      alert("✅ Submitted");
      navigate("/pi-dashboard");
    } catch (err) {
      console.error(err);
      setSubmitError(
        err.response?.data?.msg ||
          "Submission failed. Please check your files and try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <FormPage width="max-w-4xl">
      <BackButton />
      <FormHeader
        title="Project Bifurcation and registration Form"
        description="Enter the project and funding details, split the fund across heads, then sign and send to RND."
      />

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Project info */}
        <Section
          title="Project Details"
          description="PI details are filled in from your account"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <Label htmlFor="pr-title" required>
                Project Title
              </Label>
              <input
                id="pr-title"
                type="text"
                name="title"
                value={formData.title}
                onChange={handleChange}
                required
                className={inputClass(false)}
              />
            </div>

            <div>
              <Label htmlFor="pr-piName">PI Name</Label>
              <input
                id="pr-piName"
                disabled
                type="text"
                name="piName"
                value={formData.piName || ""}
                onChange={handleChange}
                className={readOnlyClass}
              />
            </div>
            <div>
              <Label htmlFor="pr-department">Department</Label>
              <input
                id="pr-department"
                disabled
                type="text"
                name="department"
                value={formData.department || ""}
                readOnly
                className={readOnlyClass}
              />
            </div>
            <div>
              <Label htmlFor="pr-piEmpId">PI Employee ID</Label>
              <input
                id="pr-piEmpId"
                type="text"
                name="piEmpId"
                value={formData.piEmpId || ""}
                onChange={handleChange}
                disabled
                className={readOnlyClass}
              />
            </div>
          </div>
        </Section>

        {/* Funding */}
        <Section
          title="Funding"
          description="Amount received and the bank transaction"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="pr-bankTransactionId" required>
                Bank Transaction ID
              </Label>
              <input
                id="pr-bankTransactionId"
                type="text"
                name="bankTransactionId"
                value={formData.bankTransactionId}
                onChange={handleChange}
                required
                className={inputClass(false)}
              />
            </div>
            <div>
              <Label htmlFor="pr-totalFundReceived" required>
                Total Fund Received (₹)
              </Label>
              <input
                id="pr-totalFundReceived"
                type="number"
                name="totalFundReceived"
                value={formData.totalFundReceived}
                onChange={handleChange}
                required
                className={inputClass(false)}
              />
            </div>
            <div>
              <Label htmlFor="pr-bifurcationYear" required>
                Funding Year
              </Label>
              <input
                id="pr-bifurcationYear"
                type="number"
                name="bifurcationYear"
                value={formData.bifurcationYear}
                onChange={handleChange}
                required
                min="2000"
                max="3000"
                step="1"
                placeholder="(e.g. 2026)"
                className={inputClass(false)}
              />
            </div>
          </div>
        </Section>

        {/* Division Heads */}
        <Section
          title="Fund Bifurcation"
          description="Split the total fund across the heads"
          actions={
            <div className="flex gap-3">
              <div className="bg-[#eef4f1] border border-[#aec3b0] px-4 py-2 rounded-xl">
                <p className="text-xs text-gray-500">Allocated</p>
                <p className="font-bold text-[#124559]">
                  ₹ {totalAllocated.toLocaleString()}
                </p>
              </div>

              <div
                className={`px-4 py-2 rounded-xl border ${
                  isExceeded
                    ? "bg-red-50 border-red-200"
                    : "bg-[#eef4f1] border-[#aec3b0]"
                }`}
              >
                <p className="text-xs text-gray-500">Remaining</p>

                <p
                  className={`font-bold ${
                    isExceeded ? "text-red-600" : "text-[#124559]"
                  }`}
                >
                  ₹ {remainingAmount.toLocaleString()}
                </p>
              </div>
            </div>
          }
        >
          {isExceeded && (
            <div className={`${errorBoxClass} mb-4`}>
              ⚠ Total bifurcation exceeds available funds
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Object.keys(formData.divisionHeads).map((head, i) => (
              <div key={i}>
                <Label htmlFor={`pr-head-${i}`} required>
                  {head}
                </Label>

                <input
                  id={`pr-head-${i}`}
                  type="number"
                  name={head}
                  value={formData.divisionHeads[head]}
                  onChange={handleChange}
                  required
                  placeholder="Enter amount"
                  className={inputClass(isExceeded)}
                />
                {head === "Overhead" && remainingAmount !== 0 && (
                  <p className="text-sm text-[#598392] mt-1">
                    Suggested Overhead Amount: ₹{" "}
                    {remainingAmount.toLocaleString()}
                  </p>
                )}
              </div>
            ))}
          </div>
        </Section>

        {/* Attachment + Private Key */}
        <Section
          title="Documents & Signature"
          description="Attach the sanction order and sign with your key"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <Label htmlFor="pr-attachment" required>
                Sanction Order (PDF Only)
              </Label>
              <input
                id="pr-attachment"
                type="file"
                accept=".pdf"
                onChange={handleFileChange}
                required
                className={fileInputClass(false)}
              />
            </div>

            <div>
              <Label htmlFor="pr-key" required>
                Enter Your Signing Key (.pem)
              </Label>
              <input
                id="pr-key"
                type="file"
                accept=".pem"
                onChange={handleKeyFileChange}
                required
                className={fileInputClass(false)}
              />
            </div>
          </div>
        </Section>

        {/* Submit Button Section */}
        {isSubmitting && (
          <div
            role="status"
            aria-live="polite"
            className={`${infoBoxClass} flex items-start gap-3`}
          >
            <span className="mt-0.5 inline-block h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-[#aec3b0] border-t-[#124559]" />
            <div>
              <p className="font-semibold">Preparing your submission…</p>
              <p className="mt-1 text-[#598392]">
                We’re securing your PDF and sending the signed project
                details. This can take a few seconds. Please keep this page
                open.
              </p>
            </div>
          </div>
        )}

        {submitError && (
          <div role="alert" className={errorBoxClass}>
            {submitError}
          </div>
        )}

        <SubmitBar message="The project is signed and sent to RND.">
          <button
            type="submit"
            disabled={isSubmitting}
            className={`${primaryBtn} sm:min-w-[180px]`}
          >
            {isSubmitting ? "Signing & Submitting…" : "Send to RND"}
          </button>
        </SubmitBar>
      </form>
    </FormPage>
  );
}
