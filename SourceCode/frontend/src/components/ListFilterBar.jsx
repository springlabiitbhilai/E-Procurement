import { CountBadge } from "./PendingNotice";

// Status filter buttons + search box used on every status / list page.
// Same look as the DRRD / Dean / Media Cell dashboards.
//
//   filters:  [{ key, label, count?, badge? }]  (count shows in brackets,
//             badge shows the red pending badge)
//   filter / onFilter:  selected key and setter (omit both for search only)
//   search / onSearch:  text and setter
//   shown / total:      optional "Showing 3 of 10" line
export default function ListFilterBar({
  filters = [],
  filter,
  onFilter,
  search,
  onSearch,
  placeholder = "Search",
  shown,
  total,
}) {
  const filtering = (search && search.trim()) || (filters.length && filter !== filters[0].key);

  return (
    <div className="mb-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        {filters.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {filters.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onFilter(item.key)}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium transition inline-flex items-center ${
                  filter === item.key ? "bg-gray-800 text-white" : "bg-white border hover:bg-gray-50"
                }`}
              >
                {item.label}
                {item.count != null && (
                  <span className={`ml-1 ${filter === item.key ? "text-gray-300" : "text-gray-500"}`}>
                    ({item.count})
                  </span>
                )}
                {item.badge ? <CountBadge count={item.badge} /> : null}
              </button>
            ))}
          </div>
        )}

        <div className="relative w-full md:w-96 md:ml-auto">
          <input
            type="text"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={placeholder}
            className="w-full p-2 pr-8 rounded-lg bg-white border outline-none focus:ring-2 focus:ring-gray-300"
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearch("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {filtering && shown != null && total != null && (
        <p className="text-sm text-gray-500 mt-2">
          Showing {shown} of {total}
          <button
            type="button"
            onClick={() => {
              onSearch("");
              if (filters.length) onFilter(filters[0].key);
            }}
            className="ml-2 underline hover:text-gray-800"
          >
            Clear filters
          </button>
        </p>
      )}
    </div>
  );
}
