import { useEffect, useState } from "react";
import { axiosInstance } from "../../config/api";
import BackButton from "../../components/BackButton";
import DecisionModal from "../../components/DecisionModel";
import {
  formatAmount,
  RELEASE_STATUS,
  signReleaseRequest,
} from "../../utils/fundRelease";

// PI: give back the amount R&D booked for an approved advertisement that
// will not be used. The request is signed and goes to R&D for approval;
// the booking is released only when R&D approves.

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString() : "";

export default function FundReleasePage() {
  const [bookings, setBookings] = useState([]);
  const [releases, setReleases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      setError("");

      const [bookingsRes, releasesRes] = await Promise.all([
        axiosInstance.get("/api/fund-release/bookings"),
        axiosInstance.get("/api/fund-release/my"),
      ]);

      setBookings(bookingsRes.data.bookings || []);
      setReleases(releasesRes.data.releases || []);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load fund bookings");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const submitRequest = async ({ privateKeyFile, reason }) => {
    try {
      setSubmitting(true);

      const { payload, signature } = await signReleaseRequest({
        privateKeyFile,
        booking: selected,
        reason,
      });

      await axiosInstance.post("/api/fund-release", { payload, signature });

      alert("✅ Fund release request sent to R&D");
      setSelected(null);
      load();
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || "Could not send the request");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6">
      <BackButton />

      <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">
        Fund Release
      </h1>
      <p className="text-gray-600 mt-1 mb-6 max-w-3xl">
        Give back fund that R&amp;D booked for an approved advertisement you no
        longer need. Your signed request goes to R&amp;D; the amount returns to
        the fund head only after R&amp;D approves.
      </p>

      {loading && <p className="text-gray-600">Loading...</p>}

      {error && (
        <p className="bg-red-100 text-red-700 p-3 rounded-lg mb-6">{error}</p>
      )}

      {!loading && !error && (
        <>
          {/* Bookings that can be released */}

          <h2 className="text-xl font-semibold text-gray-800 mb-3">
            Booked Funds
          </h2>

          {bookings.length === 0 ? (
            <div className="bg-white rounded-xl p-8 text-center shadow mb-10">
              <p className="text-gray-500">
                No booked funds. Fund is booked when R&amp;D approves the fund
                check of a manpower hiring request.
              </p>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6 mb-10">
              {bookings.map((booking) => {
                const disabled = booking.releasePending || Boolean(booking.blocker);

                return (
                  <div
                    key={booking.recruitmentId}
                    className="bg-white rounded-2xl shadow p-6 flex flex-col"
                  >
                    <h3 className="text-lg font-bold text-gray-800">
                      {booking.projectTitle}
                    </h3>
                    <p className="text-sm text-gray-500 mt-1">
                      {booking.projectCode}
                    </p>

                    <div className="mt-4 space-y-1.5 text-sm flex-1">
                      <p>
                        <span className="font-semibold">Fund Head:</span>{" "}
                        {booking.fundHead}
                      </p>
                      {booking.positions.length > 0 && (
                        <p>
                          <span className="font-semibold">Positions:</span>{" "}
                          {booking.positions.filter(Boolean).join(", ")}
                        </p>
                      )}
                      <p>
                        <span className="font-semibold">Booked Amount:</span>{" "}
                        <span className="text-orange-600 font-semibold">
                          {formatAmount(booking.amount)}
                        </span>
                      </p>
                    </div>

                    {booking.releasePending && (
                      <p className="mt-4 text-sm text-yellow-800 bg-yellow-50 rounded-lg px-3 py-2">
                        Release request pending with R&amp;D
                      </p>
                    )}
                    {!booking.releasePending && booking.blocker && (
                      <p className="mt-4 text-sm text-gray-600 bg-gray-50 rounded-lg px-3 py-2">
                        {booking.blocker}
                      </p>
                    )}

                    <button
                      disabled={disabled}
                      onClick={() => setSelected(booking)}
                      className={`mt-4 w-full px-4 py-2 rounded-lg font-medium text-white transition ${
                        disabled
                          ? "bg-gray-300 cursor-not-allowed"
                          : "bg-green-600 hover:bg-green-700"
                      }`}
                    >
                      Request Fund Release
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Request history */}

          <h2 className="text-xl font-semibold text-gray-800 mb-3">
            My Release Requests
          </h2>

          {releases.length === 0 ? (
            <div className="bg-white rounded-xl p-8 text-center shadow">
              <p className="text-gray-500">No release requests yet.</p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl shadow overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-600">
                  <tr>
                    {["Project", "Fund Head", "Amount", "Requested", "Status", "R&D Remarks"].map(
                      (h) => (
                        <th key={h} className="text-left font-semibold px-4 py-3 whitespace-nowrap">
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {releases.map((release) => {
                    const p = release.piPayload || {};
                    const status = RELEASE_STATUS[release.status];

                    return (
                      <tr key={release._id} className="border-t align-top">
                        <td className="px-4 py-3 whitespace-nowrap">{p.projectCode}</td>
                        <td className="px-4 py-3">{p.fundHead}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{formatAmount(p.amount)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{formatDate(release.createdAt)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${status?.color}`}>
                            {status?.text || release.status}
                          </span>
                          {release.decidedAt && (
                            <span className="block text-xs text-gray-500 mt-1">
                              {formatDate(release.decidedAt)}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-600">
                          {release.rndPayload?.remarks || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <DecisionModal
        open={Boolean(selected)}
        type="approve"
        title="Request Fund Release"
        description={
          selected
            ? `${formatAmount(selected.amount)} booked on "${selected.fundHead}" (${selected.projectCode}) will be sent to R&D for release. The whole booking is released.`
            : ""
        }
        confirmLabel="Sign & Send to R&D"
        showReason
        requireReason
        reasonLabel="Reason for release"
        submitting={submitting}
        onClose={() => setSelected(null)}
        onConfirm={submitRequest}
      />
    </div>
  );
}
