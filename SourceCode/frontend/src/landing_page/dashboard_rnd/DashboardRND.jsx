import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { axiosInstance } from "../../config/api";
import { getProjectData } from "../../utils/projectData";
import RndFundCheckList from "./RndFundCheckList";
import RndFundReleaseSection from "./RndFundReleaseSection";
import OfferRequestsPanel from "../../components/OfferRequestsPanel";
import { needsOfferAction, needsFundSettlement } from "../../utils/offerWorkflow";
import ListFilterBar from "../../components/ListFilterBar";
import { matchesSearch } from "../../utils/listFilter";

// Same endpoint RndFundCheckList uses. Pending = stage "RND_FUND_CHECK"
const RECRUITMENT_URL = "/api/recruitment";

// How often the badges refresh on their own (ms)
const REFRESH_MS = 60000;

// Red count bubble
const CountBadge = ({ count }) =>
  count > 0 ? (
    <span className="ml-2 inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-xs font-bold animate-pulse">
      {count > 99 ? "99+" : count}
    </span>
  ) : null;

// The R&D signed payload (string or object) -> object
const getRndPayload = (project) => {
  const p = project?.rndDecision?.signedPayload;
  if (!p) return null;
  try {
    return typeof p === "string" ? JSON.parse(p) : p;
  } catch {
    return null;
  }
};

// Works whether the API returns an array or { data: [...] }
const countItems = (data) =>
  Array.isArray(data) ? data.length : Array.isArray(data?.data) ? data.data.length : 0;

export default function DashboardRND() {
  const navigate = useNavigate();

  const [projects, setProjects] = useState([]);
  const [status, setStatus] = useState("PENDING");
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState("projects");
  const [search, setSearch] = useState("");

  // Pending-approval counts shown as alert badges
  const [pending, setPending] = useState({
    projects: 0,
    fundCheck: 0,
    offers: 0,
    // Fund Release tab: offer letter funds to settle + PI release requests
    offerFunds: 0,
    piRequests: 0,
  });

  const fetchProjects = async (selectedStatus = "PENDING") => {
    try {
      setLoading(true);

      const res = await axiosInstance.get(
        `/api/projects?status=${selectedStatus}`
      );

      setProjects(res.data);

      // The list we just loaded is the pending list, so keep the badge in sync
      if (selectedStatus === "PENDING") {
        setPending((prev) => ({ ...prev, projects: res.data.length }));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  // Fetch both pending counts. One failing request does not break the other.
  const fetchPendingCounts = async () => {
    const [proj, fund, offers, releases] = await Promise.allSettled([
      axiosInstance.get("/api/projects?status=PENDING"),
      axiosInstance.get(RECRUITMENT_URL),
      axiosInstance.get("/api/offers"),
      axiosInstance.get("/api/fund-release"),
    ]);

    setPending((prev) => ({
      projects:
        proj.status === "fulfilled" ? countItems(proj.value.data) : prev.projects,
      fundCheck:
        fund.status === "fulfilled"
          ? (fund.value.data?.recruitments || []).filter(
              (r) => r.stage === "RND_FUND_CHECK",
            ).length
          : prev.fundCheck,
      // Offer letter requests: fund check, issue offers, mark joining
      offers:
        offers.status === "fulfilled"
          ? (offers.value.data?.offers || []).filter((o) =>
              needsOfferAction(o, "RND"),
            ).length
          : prev.offers,
      // Offer letter funds R&D can deduct / return now
      offerFunds:
        offers.status === "fulfilled"
          ? (offers.value.data?.offers || []).filter(needsFundSettlement).length
          : prev.offerFunds,
      // PI release requests waiting for a decision
      piRequests:
        releases.status === "fulfilled"
          ? (releases.value.data?.releases || []).filter(
              (r) => r.status === "PENDING",
            ).length
          : prev.piRequests,
    }));
  };

  useEffect(() => {
    fetchProjects(status);
    fetchPendingCounts();

    // Keep badges fresh while the dashboard stays open
    const timer = setInterval(fetchPendingCounts, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  // Refresh counts when switching tabs (e.g. after deciding a fund check)
  useEffect(() => {
    fetchPendingCounts();
  }, [view]);

  const getBadgeColor = (status) => {
    switch (status) {
      case "APPROVED":
        return "bg-green-100 text-green-700";

      case "REJECTED":
        return "bg-red-100 text-red-700";

      default:
        return "bg-yellow-100 text-yellow-700";
    }
  };

  // Status filter is applied by the server; search runs on the loaded list
  const changeStatus = (item) => {
    setStatus(item);
    fetchProjects(item);
  };

  const shownProjects = projects.filter((project) => {
    const data = getProjectData(project);
    return matchesSearch(search, [
      data.title,
      data.department,
      data.piName,
      data.piEmpId,
      data.piEmail,
      project.piSubmission?.status,
      getRndPayload(project)?.projectCode,
    ]);
  });

  const releaseCount = pending.offerFunds + pending.piRequests;
  const totalPending =
    pending.projects + pending.fundCheck + pending.offers + releaseCount;

  // Header Refresh: reload the projects, the counts and the open tab
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshAll = () => {
    fetchProjects(status);
    fetchPendingCounts();
    setRefreshKey((k) => k + 1);
  };

  return (
    <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6">
      {/* Header */}

      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 mb-8">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold text-gray-800">
            R&D Dashboard
          </h1>

          <p className="text-gray-500">
            Verify project registrations and recruitment fund availability
          </p>
        </div>

        <button
          onClick={refreshAll}
          disabled={loading}
          className="btn-primary w-full sm:w-auto"
        >
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {/* Pending approvals alert */}

      {totalPending > 0 && (
        <div className="mb-6 p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className="font-semibold">
            ⚠ You have {totalPending} pending approval
            {totalPending > 1 ? "s" : ""}:
          </span>

          {pending.projects > 0 && (
            <button
              onClick={() => {
                setView("projects");
                setStatus("PENDING");
                fetchProjects("PENDING");
              }}
              className="underline font-medium hover:text-amber-700"
            >
              {pending.projects} project registration
              {pending.projects > 1 ? "s" : ""}
            </button>
          )}

          {pending.fundCheck > 0 && (
            <button
              onClick={() => setView("fundCheck")}
              className="underline font-medium hover:text-amber-700"
            >
              {pending.fundCheck} recruitment fund check
              {pending.fundCheck > 1 ? "s" : ""}
            </button>
          )}

          {pending.offers > 0 && (
            <button
              onClick={() => setView("offers")}
              className="underline font-medium hover:text-amber-700"
            >
              {pending.offers} offer letter request
              {pending.offers > 1 ? "s" : ""}
            </button>
          )}

          {releaseCount > 0 && (
            <button
              onClick={() => setView("releases")}
              className="underline font-medium hover:text-amber-700"
            >
              {releaseCount} fund release task
              {releaseCount > 1 ? "s" : ""}
            </button>
          )}
        </div>
      )}

      {/* View Tabs */}

      <div className="flex flex-wrap gap-3 mb-6 border-b border-gray-300 pb-4">
        {[
          {
            key: "projects",
            label: "Project Registrations",
            count: pending.projects,
          },
          {
            key: "fundCheck",
            label: "Recruitment Fund Check",
            count: pending.fundCheck,
          },
          {
            key: "offers",
            label: "Offer Letters",
            count: pending.offers,
          },
          {
            key: "releases",
            label: "Fund Release",
            count: releaseCount,
          },
        ].map((item) => (
          <button
            key={item.key}
            onClick={() => setView(item.key)}
            className={`px-5 py-2 rounded-lg font-semibold transition flex items-center ${
              view === item.key ? "bg-gray-800 text-white" : "bg-white border"
            }`}
          >
            {item.label}
            <CountBadge count={item.count} />
          </button>
        ))}
      </div>

      {view === "fundCheck" && (
        <RndFundCheckList
          onDecision={fetchPendingCounts}
          refreshKey={refreshKey}
        />
      )}

      {view === "offers" && (
        <OfferRequestsPanel
          role="RND"
          onChange={fetchPendingCounts}
          refreshKey={refreshKey}
        />
      )}

      {view === "releases" && (
        <RndFundReleaseSection
          counts={{ offerFunds: pending.offerFunds, piRequests: pending.piRequests }}
          onChange={fetchPendingCounts}
          refreshKey={refreshKey}
        />
      )}

      {view === "projects" && (
        <>
          {/* Filter */}

          <ListFilterBar
            filters={[
              { key: "PENDING", label: "Pending", badge: pending.projects },
              { key: "APPROVED", label: "Approved" },
              { key: "REJECTED", label: "Rejected" },
            ]}
            filter={status}
            onFilter={changeStatus}
            search={search}
            onSearch={setSearch}
            placeholder="Search by title, PI, employee ID, department or project code"
            shown={shownProjects.length}
            total={projects.length}
          />

          {/* Loading */}

          {loading && <p className="text-gray-600">Loading...</p>}

          {/* Empty */}

          {!loading && projects.length === 0 && (
            <div className="bg-white rounded-xl p-10 text-center shadow">
              <p className="text-gray-500">
                No {status.toLowerCase()} projects found.
              </p>
            </div>
          )}

          {!loading && projects.length > 0 && shownProjects.length === 0 && (
            <div className="bg-white rounded-xl p-10 text-center shadow">
              <p className="text-gray-500">No results match your search/filter.</p>
            </div>
          )}

          {/* Cards */}

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {shownProjects.map((project) => {
              const data = getProjectData(project);
              const rndPayload = getRndPayload(project);

              return (
                <div
                  key={project._id}
                  className="bg-white rounded-2xl shadow p-6 hover:shadow-lg transition"
                >
                  <h2 className="text-xl font-bold text-gray-800">
                    {data.title}
                  </h2>

                  <p className="text-sm text-gray-500 mt-1">{data.department}</p>

                  <div className="mt-4 space-y-2">
                    <p>
                      <span className="font-semibold">PI Name:</span>{" "}
                      {data.piName}
                    </p>

                    <p>
                      <span className="font-semibold">Employee ID:</span>{" "}
                      {data.piEmpId}
                    </p>

                    <p>
                      <span className="font-semibold">Total Fund:</span> ₹
                      {Number(data.totalFundReceived || 0).toLocaleString()}
                    </p>

                    <p>
                      <span className="font-semibold">Submitted:</span>{" "}
                      {new Date(
                        project.piSubmission?.timestamp
                      ).toLocaleDateString()}
                    </p>
                  </div>

                  <div className="mt-5">
                    <span
                      className={`px-3 py-1 rounded-full text-sm font-medium ${getBadgeColor(
                        project.piSubmission?.status
                      )}`}
                    >
                      {project.piSubmission?.status}
                    </span>
                  </div>

                  {project.piSubmission?.status === "APPROVED" &&
                    rndPayload?.projectCode && (
                      <p className="mt-4 text-sm">
                        <span className="font-semibold">Project Code:</span>{" "}
                        {rndPayload.projectCode}
                      </p>
                    )}

                  <button
                    onClick={() => navigate(`/summary/${project._id}`)}
                    className="btn-primary mt-6 w-full"
                  >
                    View Movement History
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
