// Saves a file the API returned (as a blob) straight to the user's
// Downloads folder. Opening it with window.open after waiting for the server
// is treated as a popup and silently blocked by browsers, so a hidden link
// with the `download` attribute is clicked instead.

// "2026/CSE/0002" -> "2026-CSE-0002"; keeps names safe on every OS
const UNSAFE = new Set(["<", ">", ":", '"', "|", "?", "*", "/", "\\"]);

const safeName = (name) =>
  [...String(name || "document")]
    .map((ch) => (UNSAFE.has(ch) ? "-" : ch))
    .join("")
    .replace(/\s+/g, "_")
    .replace(/-+/g, "-")
    .slice(0, 120);

export const saveFile = (data, filename, type = "application/pdf") => {
  const blob = data instanceof Blob && data.type === type ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeName(filename.replace(/\.pdf$/i, ""))}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // give the browser time to start the download before freeing the memory
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
