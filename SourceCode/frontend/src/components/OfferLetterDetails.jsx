import { saveFile } from "../utils/downloadFile";
import { axiosInstance } from "../config/api";
import { checkLetterInputs } from "../utils/offerLetters";

// ======================================
// OFFER LETTERS (R&D, end of phase 2)
//   OfferLetterForm   before issuing: letter number + address per candidate,
//                     with a preview of each letter
//   IssuedOfferLetters after issuing: download each candidate's letter
// Number format: IITBH/R&D/<financial year>/<serial>. The server suggests the
// next free serial; R&D may change it to match the dispatch register.
// ======================================

// Opens a PDF the API returns (the login token is sent, so a plain link
// would not work)
const openPdf = async (request, filename) => {
  const res = await request({ responseType: "blob" });
  saveFile(res.data, filename);
};

// Error text from a blob response
const blobError = async (err, fallback) => {
  try {
    const text = await err.response?.data?.text?.();
    return JSON.parse(text).message || fallback;
  } catch {
    return err.response?.data?.message || fallback;
  }
};

export function OfferLetterForm({ offer, prefix, letters, onChange }) {
  const candidates = offer.signedPayload?.selectedCandidates || [];

  const preview = async (letter) => {
    const name = candidates[letter.candidateIndex]?.name;
    const problem = checkLetterInputs(offer, [letter]);
    if (problem) return alert(problem);

    try {
      await openPdf((config) =>
        axiosInstance.post(
          `/api/offers/${offer._id}/offer-letter/preview`,
          {
            candidateIndex: letter.candidateIndex,
            serial: Number(letter.serial),
            address: letter.address.trim(),
          },
          config,
        ),
        `Offer-Letter-Preview-${name || letter.candidateIndex + 1}`,
      );
    } catch (err) {
      console.error(err);
      alert(await blobError(err, `Could not create the letter for ${name}`));
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm">
      <p className="font-semibold text-blue-900">Offer letter details</p>
      <p className="text-xs text-blue-800 mt-0.5">
        The next free number is filled in; change it to match the dispatch register if needed.
        The numbers and addresses are signed with the offer letters.
      </p>

      <div className="mt-3 space-y-3">
        {letters.map((letter) => {
          const c = candidates[letter.candidateIndex] || {};
          return (
            <div key={letter.candidateIndex} className="rounded-lg bg-white border p-3">
              <p className="font-semibold text-gray-800">
                {c.name} <span className="font-normal text-gray-500">· {c.position}</span>
              </p>

              <label className="block text-xs font-medium text-gray-600 mt-2 mb-1">
                Letter No.
              </label>
              <div className="flex items-center gap-1">
                <span className="text-gray-700 whitespace-nowrap">No: {prefix}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={`Letter number for ${c.name}`}
                  value={letter.serial}
                  onChange={(e) =>
                    onChange(letter.candidateIndex, "serial", e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  className="w-24 border rounded px-2 py-1"
                />
              </div>

              <label className="block text-xs font-medium text-gray-600 mt-2 mb-1">
                Address (as printed under “To,”)
              </label>
              <textarea
                rows={2}
                maxLength={400}
                aria-label={`Address of ${c.name}`}
                placeholder={"C/o ..., Street / Locality\nCity, State PIN"}
                value={letter.address}
                onChange={(e) => onChange(letter.candidateIndex, "address", e.target.value)}
                className="w-full border rounded px-2 py-1"
              />

              <button
                type="button"
                onClick={() => preview(letter)}
                className="mt-2 px-3 py-1 rounded-lg border border-blue-600 text-blue-700 hover:bg-blue-50 font-medium"
              >
                Preview letter
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function IssuedOfferLetters({ offer }) {
  const candidates = offer.signedPayload?.selectedCandidates || [];
  const letters = offer.offerLetters || [];
  if (!letters.length) return null;

  const download = async (letter) => {
    try {
      await openPdf((config) =>
        axiosInstance.get(`/api/offers/${offer._id}/offer-letter/${letter.candidateIndex}`, config),
        `Offer-Letter-${letter.letterNo}-${candidates[letter.candidateIndex]?.name || ""}`,
      );
    } catch (err) {
      console.error(err);
      alert(await blobError(err, "Could not download the offer letter"));
    }
  };

  return (
    <div className="mt-4 rounded-xl border p-4 text-sm">
      <p className="font-semibold text-gray-700 mb-2">Offer letters</p>
      <ul className="space-y-2">
        {letters.map((letter) => (
          <li
            key={letter.candidateIndex}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-50 px-3 py-2"
          >
            <span>
              <span className="font-medium">{candidates[letter.candidateIndex]?.name}</span>
              <span className="text-gray-500">
                {" "}
                · No: {letter.letterNo} · {new Date(letter.issuedOn).toLocaleDateString("en-GB")}
              </span>
            </span>
            <button
              type="button"
              onClick={() => download(letter)}
              className="px-3 py-1 rounded-lg bg-[#124559] hover:bg-[#0a2f3d] text-white font-medium"
            >
              Download offer letter
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
