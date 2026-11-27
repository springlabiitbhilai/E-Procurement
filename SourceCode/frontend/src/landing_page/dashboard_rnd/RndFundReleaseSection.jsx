import { useState } from "react";
import RndOfferFundSettlement from "./RndOfferFundSettlement";
import RndFundReleaseList from "./RndFundReleaseList";

// R&D Fund Release tab:
//   Offer Letter Funds  - settle the money blocked by the offer letters
//                         (deduct per candidate, return the rest to the PI)
//   PI Release Requests - a PI asks to give back an advertisement's booking
// counts: { offerFunds, piRequests } for the badges
export default function RndFundReleaseSection({ counts = {}, onChange, refreshKey = 0 }) {
  const [view, setView] = useState("offerFunds");

  return (
    <div>
      <div className="flex flex-wrap gap-3 mb-6">
        {[
          { key: "offerFunds", label: "Offer Letter Funds", count: counts.offerFunds },
          { key: "piRequests", label: "PI Release Requests", count: counts.piRequests },
        ].map((item) => (
          <button
            key={item.key}
            onClick={() => setView(item.key)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition flex items-center ${
              view === item.key ? "bg-[#124559] text-white" : "bg-white border"
            }`}
          >
            {item.label}
            {item.count > 0 && (
              <span className="ml-2 inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-red-600 text-white text-xs font-bold">
                {item.count > 99 ? "99+" : item.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {view === "offerFunds" ? (
        <RndOfferFundSettlement onChange={onChange} refreshKey={refreshKey} />
      ) : (
        <RndFundReleaseList onDecision={onChange} refreshKey={refreshKey} />
      )}
    </div>
  );
}
