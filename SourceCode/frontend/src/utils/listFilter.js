// Helpers for ListFilterBar (kept apart from the component for fast refresh).

// true when the search text is empty or found in any of the fields
// (case-insensitive; numbers are searched as text, so amounts can be found too)
export const matchesSearch = (search, fields) => {
  const query = String(search || "").trim().toLowerCase();
  if (!query) return true;
  return fields
    .filter((f) => f !== null && f !== undefined && f !== "")
    .some((f) => String(f).toLowerCase().includes(query));
};
