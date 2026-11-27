import { useNavigate } from "react-router-dom";

const DASHBOARDS = {
  PI: "/pi-dashboard",
  RND: "/rnd-dashboard",
  DORD: "/DORD-dashboard",
  DRRD: "/DRRD-dashboard",
  MEDIA_CELL: "/media-cell-dashboard",
};

// One back button for every page, so it looks and sits the same everywhere.
// Without `to` it goes back in history; if the page was opened directly
// (no history inside the app) it falls back to the user's dashboard.
export default function BackButton({ label = "Back", to = null, className = "" }) {
  const navigate = useNavigate();

  const handleBack = () => {
    if (to) return navigate(to);

    if ((window.history.state?.idx ?? 0) > 0) return navigate(-1);

    navigate(DASHBOARDS[localStorage.getItem("role")] || "/");
  };

  return (
    <button
      type="button"
      onClick={handleBack}
      className={`group inline-flex items-center gap-1.5 mb-4 sm:mb-6 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-sm font-medium text-gray-700 shadow-sm cursor-pointer hover:bg-[linear-gradient(90deg,#01161e_0%,#0a2f3d_55%,#124559_100%)] hover:border-[#0a2f3d] hover:text-white hover:shadow-md active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#124559] focus-visible:ring-offset-2 transition-all duration-200 ${className}`}
    >
      <svg
        className="transition-transform duration-200 group-hover:-translate-x-1"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M19 12H5M12 19l-7-7 7-7" />
      </svg>
      {label}
    </button>
  );
}
