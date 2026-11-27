import { useState, useEffect } from "react";
import Select from "react-select";
import {
  inputClass,
  readOnlyClass,
  primaryBtn,
  dangerBtn,
  fileInputClass,
  successBoxClass,
  Section,
  Label,
  FieldError,
  FormHeader,
  SubmitBar,
} from "../../components/form";
import {
  readPem,
  importPrivateKey,
  signData,
  canonicalPayload,
} from "../../../src/utils/digitalSignature";
import { API_URL, axiosInstance } from "../../config/api";

// component
export default function RndCodeCreationForm({ onClose }) {

  const [piList, setPiList] = useState([]);
  const [success, setSuccess] = useState(false);
  const [loadingCode, setLoadingCode] = useState(false);

  const [formData, setFormData] = useState({
    projectCode: "",
    department: "",
    piEmpId: "",
    piName: "",
    sequenceNumber: "",
    year: "",
    privateKeyFile: null,
  });
  const [errors, setErrors] = useState({});

  const handleChange = async (e) => {
    const { name, value } = e.target;

    // clear field error
    setErrors((prev) => ({
      ...prev,
      [name]: "",
    }));

    if (name === "department") {
      setLoadingCode(true);

      try {
        const res = await axiosInstance.post(`/api/projects/project-code`, {
          department: value,
        });

        const data = res.data;

        setFormData((prev) => ({
          ...prev,
          department: value,
          projectCode: data.projectCode,
          sequenceNumber: data.sequenceNumber,
          year: data.year,
        }));
      } catch (err) {
        console.error(err);
        alert("Error generating project code");

        setFormData((prev) => ({
          ...prev,
          projectCode: "",
        }));
      } finally {
        setLoadingCode(false);
      }

      return;
    }
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
  };

  // pilist for dropdown list
  useEffect(() => {
    axiosInstance
    .get("/api/projects/pi-list")
    .then((res) => setPiList(res.data))
    .catch((err) => console.error(err));
  }, []);
  const options = piList.map((pi) => ({
    value: pi.fullName,
    label: `${pi.fullName}`,
  }));

  const validate = () => {
    let newErrors = {};

    if (!formData.department) {
      newErrors.department = "Department is required";
    }

    // if (!formData.totalFundReceived) {
    //   newErrors.totalFundReceived = "Total fund is required";
    // } else if (Number(formData.totalFundReceived) <= 0) {
    //   newErrors.totalFundReceived = "Amount must be greater than 0";
    // }

    // if (!formData.bankTransactionId) {
    //   newErrors.bankTransactionId = "Transaction ID is required";
    // }

    if (!formData.piEmpId) {
      newErrors.piEmpId = "Please select a PI";
    }

    if (!formData.privateKeyFile) {
      newErrors.privateKeyFile = "Private key is required";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e) => {
  e.preventDefault();

  try {
    if (!validate()) return;

    const payload = canonicalPayload({
      projectCode: formData.projectCode,
      department: formData.department,
      piEmpId: formData.piEmpId,
      piName: formData.piName,
    });

    const pem = await readPem(formData.privateKeyFile);

    const privateKey = await importPrivateKey(pem);

    const signature = await signData(privateKey, payload);

    await axiosInstance.post(`/api/projects`, {
      ...formData,
      payload,
      signature,
    },
     {
  });

    setSuccess(true);

  } catch (err) {
    console.error(err);

    alert(
      err.response?.data?.message ||
      "Signature verification failed"
    );
  }
};

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className={dangerBtn}
        >
          ✕
        </button>
      </div>

      <FormHeader
        title="Create Project Code"
        description="Pick the department to generate the code, choose the PI, then sign and send it to the PI."
      />

      {success ? (
        <div className={`${successBoxClass} text-center`}>
          ✅ Project Successfully Created & Sent to PI
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Department + Project Code */}
          <Section
            title="Project Code"
            description="The code is generated from the department"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="rc-department">Department</Label>

                <select
                  id="rc-department"
                  name="department"
                  value={formData.department}
                  onChange={handleChange}
                  className={inputClass(errors.department)}
                >
                  <option value="">Select Department</option>
                  <option value="CSE">CSE</option>
                  <option value="ECE">ECE</option>
                  <option value="ELECTRICAL">ELECTRICAL</option>
                  <option value="MECHANICAL">MECHANICAL</option>
                  <option value="CIVIL">CIVIL</option>
                </select>
                <FieldError message={errors.department} />
              </div>

              {/* Project Code */}
              <div>
                <Label htmlFor="rc-projectCode">Project Code</Label>

                <input
                  id="rc-projectCode"
                  type="text"
                  value={loadingCode ? "Generating..." : formData.projectCode}
                  disabled
                  className={readOnlyClass}
                />
              </div>
            </div>
          </Section>

          {/* Total Fund Received  */}
          {/* <div>
            <label className="block text-sm font-medium text-gray-600 mb-1">
              Total Fund Received
            </label>

            <input
              type="number"
              name="totalFundReceived"
              value={formData.totalFundReceived}
              onChange={handleChange}
              className="w-full border border-gray-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500"
            />
            {errors.totalFundReceived && (
              <p className="text-red-500 text-sm">{errors.totalFundReceived}</p>
            )}
          </div> */}

          {/* Transaction ID */}
          {/* <div>
            <label className="block text-sm font-medium text-gray-600 mb-1">
              Bank Transaction ID
            </label>

            <input
              type="text"
              name="bankTransactionId"
              value={formData.bankTransactionId}
              onChange={handleChange}
              className="w-full border border-gray-300 rounded-lg px-4 py-2 focus:ring-2 focus:ring-blue-500"
            />
            {errors.bankTransactionId && (
              <p className="text-red-500 text-sm">{errors.bankTransactionId}</p>
            )}
          </div> */}

          {/* PI */}
          <Section
            title="Principal Investigator"
            description="The PI who will receive this project code"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="rc-piName">PI Name</Label>

                <Select
                  inputId="rc-piName"
                  className="w-full text-sm"
                  options={options}
                  value={options.find((opt) => opt.value === formData.piName)}
                  onChange={(selected) => {
                    const selectedPI = piList.find(
                      (pi) => pi.fullName === selected.value,
                    );

                    setFormData((prev) => ({
                      ...prev,
                      piEmpId: selectedPI.employeeId,
                      piName: selectedPI.fullName,
                    }));

                    // clear error (important UX improvement)
                    setErrors((prev) => ({
                      ...prev,
                      piName: "",
                    }));
                  }}
                  placeholder="Select PI Full Name"
                  maxMenuHeight={120}
                  theme={(theme) => ({
                    ...theme,
                    borderRadius: 8,
                    colors: {
                      ...theme.colors,
                      primary: "#598392",
                      primary25: "#eef4f1",
                      primary50: "#aec3b0",
                    },
                  })}
                  styles={{
                    control: (base) => ({ ...base, minHeight: 42 }),
                  }}
                />

                <FieldError message={errors.piName} />
              </div>

              {/* PI Employee ID */}
              <div>
                <Label htmlFor="rc-piEmpId">PI Employee ID</Label>

                <input
                  id="rc-piEmpId"
                  type="text"
                  name="piEmpId"
                  value={formData.piEmpId}
                  onChange={handleChange}
                  className={readOnlyClass}
                  disabled
                />
              </div>
            </div>
          </Section>

          {/* Signing key */}
          <Section
            title="Signature"
            description="Sign the project code with your key"
          >
            <Label htmlFor="rc-privateKeyFile">Upload Signing Key</Label>

            <input
              id="rc-privateKeyFile"
              type="file"
              name="privateKeyFile"
              accept=".pem"
              onChange={(e) => {
                setFormData((prev) => ({
                  ...prev,
                  privateKeyFile: e.target.files[0],
                }));

                setErrors((prev) => ({
                  ...prev,
                  privateKeyFile: "",
                }));
              }}
              className={fileInputClass(errors.privateKeyFile)}
            />
            <FieldError message={errors.privateKeyFile} />
          </Section>

          {/* Buttons */}
          <SubmitBar message="The project code is signed and sent to the PI.">
            <button
              type="submit"
              disabled={loadingCode || !formData.projectCode}
              className={`${primaryBtn} w-full sm:w-auto sm:min-w-[180px]`}
            >
              Sign & Send to PI
            </button>
          </SubmitBar>
        </form>
      )}
    </div>
  );
}
