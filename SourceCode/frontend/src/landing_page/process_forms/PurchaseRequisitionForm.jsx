import { useState, useEffect } from "react";
import { API_URL, axiosInstance } from "../../config/api";
import { useLocation } from "react-router-dom";
import BackButton from "../../components/BackButton";
import {
  inputClass,
  pickerClass,
  primaryBtn,
  infoBoxClass,
  openPicker,
  Section,
  Label,
  FormPage,
  FormHeader,
  SubmitBar,
} from "../../components/form";


// eslint-disable-next-line no-unused-vars
 async function readPem(file) {
  const text = await file.text();
  return text
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s+/g, "");
}

// eslint-disable-next-line no-unused-vars
async function importPrivateKey(pem) {
  const binary = Uint8Array.from(atob(pem), c => c.charCodeAt(0));

  return await window.crypto.subtle.importKey(
    "pkcs8",
    binary.buffer,
    {
      name: "RSASSA-PKCS1-v1_5",
      hash: "SHA-256",
    },
    false,
    ["sign"]
  );
}

// async function signHash(privateKey, hashHex) {
//   const data = new TextEncoder().encode(hashHex);

//   const signature = await window.crypto.subtle.sign(
//     "RSASSA-PKCS1-v1_5",
//     privateKey,
//     data
//   );

//   return btoa(String.fromCharCode(...new Uint8Array(signature)));
// }


// for sorting top-level keys in payload
// eslint-disable-next-line no-unused-vars
function canonicalPayload(obj) {
  const ordered = {};
  Object.keys(obj).sort().forEach(k => {
    ordered[k] = obj[k];
  });
  return ordered;
}

// Print mode: values are shown as text in a light box instead of inputs
const printValueClass =
  "block min-h-[42px] w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-800";
const printTextClass = `${printValueClass} min-h-[80px] whitespace-pre-wrap`;

// Radio option row
const radioLabelClass =
  "inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer";
const radioInputClass = "h-4 w-4 accent-[#124559] cursor-pointer";

// Heading bar inside a section (e.g. "Recommendation and Certification")
const bandClass =
  "rounded-lg bg-[#eef4f1] border border-[#aec3b0] text-center text-sm font-semibold text-[#124559] py-2 px-3";

// Signature placeholders
const signBoxClass =
  "border-t border-dashed border-gray-400 pt-2 text-sm font-medium text-gray-600";

export default function PurchaseRequisitionForm() {
    // const [privateKeyFile, setPrivateKeyFile] = useState(null);
    const location = useLocation();
const isPrint = new URLSearchParams(location.search).get("print") === "true";
  const [form, setForm] = useState({
    name: "",
    department: "",
    budgetType: "",
    projectNo: "",
    budgetHead: "",
    budgetAmount: "",
    justification: "",
    interDept: "",
    materialType: "",
    itemDetails: "",
    gemAvailable: "",
    procurementMethod: "",
    otherMode: "",
    supplyRequirements: "",
    date: "",
    techRemarks:"",
    recommendationRemarks:"",
    suggestedSuppliers: [
      { name: "", email: "" },
      { name: "", email: "" },
      { name: "", email: "" },
      { name: "", email: "" },
      { name: "", email: "" },
    ],
  });
useEffect(() => {
  if (isPrint) {
    const saved = localStorage.getItem("printFormData");
    if (saved) {
      setForm(JSON.parse(saved));
    }
  }
}, [isPrint]);
  function handleChange(e) {
    setForm({ ...form, [e.target.name]: e.target.value });
  }

  function updateSupplier(index, field, value) {
    const suppliers = [...form.suggestedSuppliers];
    suppliers[index][field] = value;
    setForm({ ...form, suggestedSuppliers: suppliers });
  }

async function handleSecureSubmit() {
  try {
    const response = await axiosInstance.post(
      `/purchase/submit`,
      form,
      {
        responseType: "blob", // IMPORTANT
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token")}`,
        },
      }
    );

    // Create download link
    const url = window.URL.createObjectURL(
      new Blob([response.data], { type: "application/pdf" })
    );

    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", "PurchaseRequisition.pdf");
    document.body.appendChild(link);
    link.click();
    link.remove();

    alert("✅ PDF Generated Successfully");

  } catch (err) {
    console.error(err);
    alert("❌ Submission Failed");
  }
}
  return (
    <FormPage width="max-w-5xl">
      {!isPrint && <BackButton />}
      <FormHeader
        title="Purchase Requisition Form"
        description="Fill the indent, budget and procurement details, then submit to generate the signed requisition PDF."
      />

      {/* INDENTER */}
      <Section
        title="Indenter Details"
        description="Who is raising the requisition"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label htmlFor="pr-date">Date</Label>
            {isPrint ? (
              <span className={printValueClass}>{form.date}</span>
            ) : (
              <input
                id="pr-date"
                type="date"
                name="date"
                value={form.date}
                onChange={handleChange}
                onClick={openPicker}
                className={pickerClass(false)}
              />
            )}
          </div>

          <div>
            <Label htmlFor="pr-name">Name of Indenter</Label>
            {isPrint ? (
              <span className={printValueClass}>{form.name}</span>
            ) : (
              <input
                id="pr-name"
                name="name"
                value={form.name}
                onChange={handleChange}
                className={inputClass(false)}
              />
            )}
          </div>

          <div className="md:col-span-2">
            <Label htmlFor="pr-department">
              Department which project, which PI
            </Label>
            {isPrint ? (
              <span className={printValueClass}>{form.department}</span>
            ) : (
              <input
                id="pr-department"
                name="department"
                value={form.department}
                onChange={handleChange}
                className={inputClass(false)}
              />
            )}
          </div>
        </div>
      </Section>

      {/* BUDGET */}
      <Section
        title="Budget Details"
        description="Budget head and the amount to be charged"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <p className="block text-sm font-medium mb-1.5 text-gray-700">
              Budget Head (Pl. Tick)
            </p>
            <div className="flex flex-wrap gap-6">
              {["Project", "CPDA"].map((type) => (
                <label key={type} className={radioLabelClass}>
                  {isPrint ? (
                    <span>
                      {form.budgetType === type ? "☑" : "☐"} {type}
                    </span>
                  ) : (
                    <>
                      <input
                        type="radio"
                        name="budgetType"
                        value={type}
                        checked={form.budgetType === type}
                        onChange={handleChange}
                        className={radioInputClass}
                      />
                      {type}
                    </>
                  )}
                </label>
              ))}
            </div>
          </div>

          <div className="md:col-span-2">
            <Label htmlFor="pr-projectNo">Department Name / Project No.</Label>
            {isPrint ? (
              <span className={printValueClass}>{form.projectNo}</span>
            ) : (
              <input
                id="pr-projectNo"
                name="projectNo"
                value={form.projectNo}
                onChange={handleChange}
                className={inputClass(false)}
              />
            )}
          </div>

          <div>
            <Label htmlFor="pr-budgetHead">Budget Head</Label>
            {isPrint ? (
              <span className={printValueClass}>{form.budgetHead}</span>
            ) : (
              <input
                id="pr-budgetHead"
                name="budgetHead"
                value={form.budgetHead}
                onChange={handleChange}
                className={inputClass(false)}
              />
            )}
          </div>

          <div>
            <Label htmlFor="pr-budgetAmount">Budget Amount</Label>
            {isPrint ? (
              <span className={printValueClass}>{form.budgetAmount}</span>
            ) : (
              <input
                id="pr-budgetAmount"
                name="budgetAmount"
                value={form.budgetAmount}
                onChange={handleChange}
                className={inputClass(false)}
              />
            )}
          </div>
        </div>
      </Section>

      {/* PROCUREMENT */}
      <Section
        title="Procurement Details"
        description="What is being procured, why, and how"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <Label htmlFor="pr-justification">
              Justification / Purpose of the procurement
            </Label>
            {isPrint ? (
              <div className={printTextClass}>{form.justification}</div>
            ) : (
              <textarea
                id="pr-justification"
                rows="3"
                name="justification"
                value={form.justification}
                onChange={handleChange}
                className={inputClass(false)}
              />
            )}
          </div>

          <div>
            <p className="block text-sm font-medium mb-1.5 text-gray-700">
              Wheather the material will be used Inter-departmentally?
            </p>
            <div className="flex flex-wrap gap-6">
              {["Yes", "No"].map((v) => (
                <label key={v} className={radioLabelClass}>
                  {isPrint ? (
                    <span>
                      {form.interDept === v ? "☑" : "☐"} {v}
                    </span>
                  ) : (
                    <input
                      type="radio"
                      name="interDept"
                      value={v}
                      checked={form.interDept === v}
                      onChange={handleChange}
                      className={radioInputClass}
                    />
                  )}
                </label>
              ))}
            </div>
          </div>

          <div>
            <p className="block text-sm font-medium mb-1.5 text-gray-700">
              Type of Material
            </p>
            <div className="flex flex-wrap gap-6">
              {["Consumable", "Asset", "NonConsumable"].map((type) => (
                <label key={type} className={radioLabelClass}>
                  {isPrint ? (
                    <span>
                      {form.materialType === type ? "☑" : "☐"} {type}
                    </span>
                  ) : (
                    <input
                      type="radio"
                      name="materialType"
                      value={type}
                      checked={form.materialType === type}
                      onChange={handleChange}
                      className={radioInputClass}
                    />
                  )}
                </label>
              ))}

              <label className={radioLabelClass}>
                <input
                  type="radio"
                  name="materialType"
                  value="Asset"
                  onChange={handleChange}
                  className={radioInputClass}
                />{" "}
                Limited Time Asset
              </label>

              <label className={radioLabelClass}>
                <input
                  type="radio"
                  name="materialType"
                  value="NonConsumable"
                  onChange={handleChange}
                  className={radioInputClass}
                />{" "}
                Non-Consumables
              </label>
            </div>
          </div>

          <div className="md:col-span-2">
            <Label htmlFor="pr-itemDetails">
              Details of the item/s to be procured.
            </Label>
            {isPrint ? (
              <div className={printTextClass}>{form.itemDetails}</div>
            ) : (
              <textarea
                id="pr-itemDetails"
                rows="3"
                name="itemDetails"
                value={form.itemDetails}
                onChange={handleChange}
                className={inputClass(false)}
              />
            )}
          </div>

          <div>
            <Label htmlFor="pr-gemAvailable">
              Availability of the item in GeM (Govt. e-Marketplace) Portal:
            </Label>
            {isPrint ? (
              <span className={printValueClass}>{form.gemAvailable}</span>
            ) : (
              <select
                id="pr-gemAvailable"
                name="gemAvailable"
                value={form.gemAvailable}
                onChange={handleChange}
                className={inputClass(false)}
              >
                <option value="">Select</option>
                <option>Yes</option>
                <option>No</option>
              </select>
            )}
          </div>

          <div>
            <Label htmlFor="pr-procurementMethod">Procurement method</Label>
            {isPrint ? (
              <span className={printValueClass}>{form.procurementMethod}</span>
            ) : (
              <>
                <select
                  id="pr-procurementMethod"
                  name="procurementMethod"
                  value={form.procurementMethod}
                  onChange={handleChange}
                  className={inputClass(false)}
                >
                  <option value="">Select Method</option>
                  <option>GeM</option>
                  <option>Open Tender</option>
                  <option>Limited Tender</option>
                  <option>PAC</option>
                  <option>Other</option>
                </select>

                {form.procurementMethod === "Other" && (
                  <input
                    name="otherMode"
                    placeholder="Specify"
                    onChange={handleChange}
                    className={`${inputClass(false)} mt-2`}
                  />
                )}
              </>
            )}
            <p className="text-xs text-gray-500 mt-1">
              (*For PAC Procurement, PAC certificate or Justification should
              be attached)
            </p>
          </div>

          <div className="md:col-span-2">
            <Label htmlFor="pr-supplyRequirements">
              Any specific supplying requirements: (To be mentioned clearly by
              the indenter)
            </Label>
            {isPrint ? (
              <div className={printTextClass}>{form.supplyRequirements}</div>
            ) : (
              <textarea
                id="pr-supplyRequirements"
                rows="3"
                name="supplyRequirements"
                value={form.supplyRequirements}
                onChange={handleChange}
                className={inputClass(false)}
              />
            )}
          </div>
        </div>
      </Section>

      {/* SUPPLIERS */}
      <Section
        title="Suggested Supplier(s)*"
        description="*In case of limited tender, minimum five potential bidders/ suppliers must be included."
      >
        <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="bg-[#eef4f1] text-[#124559]">
                <th className="px-3 py-2.5 text-left font-semibold w-16">
                  S.No
                </th>
                <th className="px-3 py-2.5 text-left font-semibold">
                  Name & Address
                </th>
                <th className="px-3 py-2.5 text-left font-semibold">
                  Email (Registered with CPP Portal) & Contact No.
                </th>
              </tr>
            </thead>
            <tbody>
              {form.suggestedSuppliers.map((s, i) => (
                <tr key={i} className="border-t border-gray-200">
                  <td className="px-3 py-2 text-gray-600">{i + 1}</td>
                  <td className="px-3 py-2">
                    {isPrint ? (
                      <span>{s.name}</span>
                    ) : (
                      <input
                        className={inputClass(false)}
                        value={s.name}
                        onChange={(e) =>
                          updateSupplier(i, "name", e.target.value)
                        }
                      />
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {isPrint ? (
                      <span>{s.email}</span>
                    ) : (
                      <input
                        className={inputClass(false)}
                        value={s.email}
                        onChange={(e) =>
                          updateSupplier(i, "email", e.target.value)
                        }
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 text-right text-sm font-semibold text-gray-700">
          Signature of Indenter
        </div>
      </Section>

      {/* TECHNICAL SPECIFICATIONS */}
      <Section
        title="Technical Verification"
        description="Technical specifications checked & verified by"
      >
        <div>
          <Label htmlFor="pr-techRemarks">Remarks (if any):</Label>
          {isPrint ? (
            <div className={printTextClass}>{form.techRemarks}</div>
          ) : (
            <textarea
              id="pr-techRemarks"
              rows="3"
              name="techRemarks"
              value={form.techRemarks}
              onChange={handleChange}
              className={inputClass(false)}
            />
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-center mt-8">
          <div className={signBoxClass}>Member</div>
          <div className={signBoxClass}>Member</div>
          <div className={signBoxClass}>Member</div>
          <div className={signBoxClass}>Member</div>
        </div>

        <p className="text-xs text-gray-500 mt-4 italic">
          *Purchases related to all cases should be checked & verified by
          related DPC / IPC / CIF Purchase Committee.
        </p>
      </Section>

      {/* RECOMMENDATION */}
      <Section
        title="Recommendation and Certification"
        description="Recommendation by the faculty in-charge and fund availability"
      >
        <div>
          <Label htmlFor="pr-recommendationRemarks">Remarks (if any):</Label>
          {isPrint ? (
            <div className={printTextClass}>{form.recommendationRemarks}</div>
          ) : (
            <textarea
              id="pr-recommendationRemarks"
              rows="3"
              name="recommendationRemarks"
              value={form.recommendationRemarks}
              onChange={handleChange}
              className={inputClass(false)}
            />
          )}
        </div>

        <p className={`${infoBoxClass} mt-4`}>
          I certify that the items being requisitioned for purchase are not
          stocked in the department in sufficient numbers and these items
          are required in numbers in addition to those stocked in the
          department.
        </p>

        <div className="mt-6 text-right text-sm font-semibold text-gray-700">
          Faculty In-charge (DoAA / DoFA / DoSA / DoRD) / HoD / Registrar
        </div>

        <div className="mt-4 mb-6 text-xs text-gray-500 italic space-y-1">
          <p>
            *Purchase related to Academic affairs to be recommended by
            Faculty I/c DoAA
          </p>
          <p>
            *Purchase related to Faculty affairs to be recommended by
            Faculty I/c DoFA
          </p>
          <p>
            *Purchase related to Student affairs to be recommended by
            Faculty I/c DoSA
          </p>
          <p>
            *Purchase related to Research/Projects to be recommended by
            Faculty I/c DoRD
          </p>
          <p>
            *Purchase related to all other cases to be recommended by HoD /
            Registrar.
          </p>
        </div>

        <div className={bandClass}>
          Availability of Fund (to be verified by Account Section &
          Recommended by Registrar)
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-center mt-8">
          <div className={signBoxClass}>Dealing Asst. (F&A/R&D)</div>
          <div className={signBoxClass}>Deputy Registrar ( F&A/ R&D) </div>
          <div className={signBoxClass}>Registrar</div>
        </div>
      </Section>

      {/* APPROVAL */}
      <Section
        title="Approval of the Competent Authority"
        description="Final approval of the requisition"
      >
        <div>
          <Label htmlFor="pr-approvalRemarks">Remarks (if any):</Label>
          {isPrint ? (
            <div className={printTextClass}>{form.techRemarks}</div>
          ) : (
            <textarea
              id="pr-approvalRemarks"
              rows="3"
              name="techRemarks"
              value={form.techRemarks}
              onChange={handleChange}
              className={inputClass(false)}
            />
          )}
        </div>

        <div className="mt-6 text-right text-sm font-semibold text-gray-700">
          HOD/DORD/Registrar/Director
        </div>
      </Section>

     {/* <div className="mt-6">
  <label className="font-semibold">Upload Private Key:</label>
  <input
    type="file"
    accept=".pem"
    onChange={(e) => setPrivateKeyFile(e.target.files[0])}
    className="block mt-2"
  />
</div> */}

      {!isPrint && (
        <SubmitBar message="A PDF of the requisition is downloaded after submitting.">
          <button
            type="button"
            onClick={handleSecureSubmit}
            className={`${primaryBtn} sm:min-w-[180px]`}
          >
            Submit Securely
          </button>
        </SubmitBar>
      )}
    </FormPage>
  );
}
