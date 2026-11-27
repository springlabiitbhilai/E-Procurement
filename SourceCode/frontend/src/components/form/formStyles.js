// ======================================
// SHARED FORM LOOK
// Every form page uses these pieces so they all look the same as the
// MoM form: page background, header card, section cards, inputs, buttons.
// Colors come from the menu bar (navbar.css).
// ======================================

/* ---------- Class strings ---------- */

const baseInput =
  "w-full border rounded-lg px-3 py-2.5 text-sm text-gray-800 bg-white outline-none transition placeholder:text-gray-400 focus:border-[#598392] focus:ring-2 focus:ring-[#598392]/30";

// Red border when the field has an error
export const inputClass = (error) =>
  `${baseInput} ${error ? "border-red-500 bg-red-50/40" : "border-gray-300 hover:border-gray-400"}`;

export const readOnlyClass = `${baseInput} border-gray-200 bg-gray-50 text-gray-600 cursor-not-allowed`;

// Date / time inputs: same as inputClass, plus a pointer (use with openPicker)
export const pickerClass = (error) => `${inputClass(error)} cursor-pointer`;

export const primaryBtn =
  "inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#124559] hover:bg-[#0a2f3d] shadow-sm transition disabled:bg-gray-400 disabled:cursor-not-allowed";

export const outlineBtn =
  "inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-sm font-medium border border-[#598392] text-[#124559] bg-white hover:bg-[#124559] hover:text-white transition disabled:opacity-50 disabled:cursor-not-allowed";

export const dangerBtn =
  "inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium text-red-600 border border-red-200 bg-white hover:bg-red-50 hover:border-red-300 transition disabled:opacity-50 disabled:cursor-not-allowed";

// File picker: dashed box + teal "Choose file" button
export const fileInputClass = (error) =>
  `w-full text-sm text-gray-600 rounded-lg border-2 border-dashed p-3 bg-white cursor-pointer transition file:mr-3 file:rounded-md file:border-0 file:bg-[#124559] file:px-4 file:py-2 file:text-sm file:font-medium file:text-white file:cursor-pointer hover:file:bg-[#0a2f3d] ${
    error
      ? "border-red-400 bg-red-50/40"
      : "border-gray-300 hover:border-[#598392]"
  }`;

// Small teal pill (tags, counts, "Chair (PI)" etc.)
export const chipClass =
  "inline-flex items-center rounded-full bg-[#eef4f1] border border-[#aec3b0] px-3 py-1 text-xs font-medium text-[#124559]";

// Soft boxes for notes, summaries and messages
export const infoBoxClass =
  "rounded-xl border border-[#aec3b0] bg-[#eef4f1] p-3 sm:p-4 text-sm text-[#124559]";
export const warnBoxClass =
  "rounded-xl border border-amber-200 bg-amber-50 p-3 sm:p-4 text-sm text-amber-900";
export const errorBoxClass =
  "rounded-xl border border-red-200 bg-red-50 p-3 sm:p-4 text-sm text-red-700";
export const successBoxClass =
  "rounded-xl border border-green-200 bg-green-50 p-3 sm:p-4 text-sm text-green-800";

// Repeated item inside a section (a candidate, an item row...)
export const itemCardClass =
  "border border-gray-200 border-l-4 border-l-[#598392] rounded-xl p-4 sm:p-5 bg-[#f8faf9]";

/* ---------- Helpers ---------- */

// Open the date/time picker when the box is clicked anywhere, not only
// on the small calendar/clock icon
export const openPicker = (e) => {
  try {
    e.currentTarget.showPicker?.();
  } catch {
    // Older browsers: the icon still works
  }
};

