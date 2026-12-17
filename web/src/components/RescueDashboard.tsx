import { useCallback, useEffect, useState } from "react";
import {
  Baby,
  Clock,
  ExternalLink,
  Fuel,
  HeartPulse,
  MapPin,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  UserRound,
  Users,
} from "lucide-react";
import {
  fetchActiveBeacons,
  sampleDrillBeacons,
  type ActiveBeacon,
  type TriageFlag,
} from "../lib/tracking";
import { toneHex } from "../lib/tone";
import { tr, type LangCode } from "../lib/i18n";

type Props = {
  lang: LangCode;
  refreshToken?: number;
};

function priorityTier(b: ActiveBeacon): {
  label: string;
  color: string;
} {
  if (b.flags.includes("medical") || b.priorityScore >= 100) {
    return { label: "CRITICAL", color: toneHex.danger };
  }
  if (b.flags.includes("infant") || b.flags.includes("elderly") || b.priorityScore >= 35) {
    return { label: "HIGH", color: toneHex.hot };
  }
  if (b.flags.includes("lowFuel") || b.priorityScore >= 20) {
    return { label: "MODERATE", color: toneHex.caution };
  }
  return { label: "STANDARD", color: toneHex.safe };
}

function formatAge(seconds: number): string {
  if (seconds < 60) return "Just now";
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m ago`;
}

function FlagBadge({ flag, lang }: { flag: TriageFlag; lang: LangCode }) {
  const cfg = {
    medical: { icon: HeartPulse, key: "triageMedical" as const },
    infant: { icon: Baby, key: "triageInfant" as const },
    elderly: { icon: UserRound, key: "triageElderly" as const },
    lowFuel: { icon: Fuel, key: "triageLowFuel" as const },
  }[flag];
  const Icon = cfg.icon;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-paper/80 px-2.5 py-0.5 text-[11px] font-medium text-ink">
      <Icon size={12} strokeWidth={2} aria-hidden />
      {tr(lang, cfg.key)}
    </span>
  );
}

export default function RescueDashboard({ lang, refreshToken = 0 }: Props) {
  const [beacons, setBeacons] = useState<ActiveBeacon[]>([]);
  const [mode, setMode] = useState<"live" | "local">("local");
  const [showDrill, setShowDrill] = useState(true);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchActiveBeacons();
      setBeacons(res.beacons);
      setMode(res.mode);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 15_000);
    return () => clearInterval(id);
  }, [load, refreshToken]);

  const combined = [
    ...beacons,
    ...(showDrill ? sampleDrillBeacons() : []),
  ].sort(
    (a, b) => b.priorityScore - a.priorityScore || a.ageSeconds - b.ageSeconds
  );

  const totalPax = combined.reduce((sum, b) => sum + b.passengers, 0);
  const criticalCount = combined.filter(
    (b) => b.flags.includes("medical") || b.priorityScore >= 100
  ).length;

  return (
    <section className="mt-6 flex flex-col gap-4" aria-label={tr(lang, "rescueTitle")}>
      <div className="rounded-[22px] border border-line bg-paper/75 p-5 backdrop-blur-md">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-ink-soft">
              {tr(lang, "rescueAgencies")}
            </p>
            <h2 className="mt-1 font-display text-2xl text-ink">
              {tr(lang, "rescueTitle")}
            </h2>
            <p className="mt-1 max-w-xl text-[14px] text-ink-soft">
              {tr(lang, "rescueSubtitle")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowDrill((v) => !v)}
              className="rounded-full border border-line bg-paper/80 px-3.5 py-2 text-[12px] font-medium text-ink transition-colors hover:border-ink"
            >
              {showDrill ? tr(lang, "rescueHideDrill") : tr(lang, "rescueShowDrill")}
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper/80 px-3.5 py-2 text-[12px] font-medium text-ink transition-colors hover:border-ink"
            >
              <RefreshCw
                size={13}
                className={loading ? "animate-spin" : ""}
                aria-hidden
              />
              {tr(lang, "rescueRefresh")}
            </button>
            <a
              href="tel:112"
              className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 font-display text-[13px] font-semibold text-paper"
            >
              <PhoneCall size={14} aria-hidden />
              {tr(lang, "rescueCall112")}
            </a>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3 border-t border-line/70 pt-4">
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-ink-soft">
              {tr(lang, "rescueVehicles")}
            </p>
            <p className="mt-0.5 font-display text-2xl text-ink tnum">
              {combined.length}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-ink-soft">
              {tr(lang, "rescuePassengers")}
            </p>
            <p className="mt-0.5 font-display text-2xl text-ink tnum">
              {totalPax}
            </p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-ink-soft">
              {tr(lang, "rescueCritical")}
            </p>
            <p className="mt-0.5 font-display text-2xl text-ink tnum">
              {criticalCount}
            </p>
          </div>
        </div>
        <p className="mt-3 text-[11px] text-ink-soft">
          {mode === "live"
            ? tr(lang, "rescueLiveFeedNote")
            : tr(lang, "rescueLocalFeedNote")}
        </p>
      </div>

      {combined.length === 0 ? (
        <div className="rounded-[22px] border border-line bg-paper/75 p-6 text-center backdrop-blur-md">
          <ShieldAlert size={22} className="mx-auto text-ink-soft" aria-hidden />
          <p className="mt-2 font-display text-base text-ink">
            {tr(lang, "rescueEmpty")}
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {combined.map((b) => {
            const tier = priorityTier(b);
            const mapHref = `https://maps.google.com/?q=${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
            return (
              <li
                key={b.sessionId}
                className="rounded-[22px] border border-line bg-paper/80 p-4 backdrop-blur-md sm:p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-ink tnum">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: tier.color }}
                        />
                        {tier.label} · {b.priorityScore}
                      </span>
                      <span className="rounded-full bg-ink/5 px-2.5 py-0.5 text-[11px] font-medium text-ink-soft">
                        {b.vehicleType}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[12px] text-ink-soft tnum">
                        <Users size={13} aria-hidden />
                        {b.passengers}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[12px] text-ink-soft tnum">
                        <Clock size={12} aria-hidden />
                        {formatAge(b.ageSeconds)}
                      </span>
                      {b.source !== "live" && (
                        <span className="rounded-full border border-line px-2 py-0.5 text-[10px] uppercase tracking-wider text-ink-soft">
                          {b.source === "drill" ? "Drill" : "Local"}
                        </span>
                      )}
                    </div>

                    <p className="mt-2 flex items-center gap-1.5 font-display text-lg text-ink">
                      <MapPin size={16} className="shrink-0 text-ink" aria-hidden />
                      {b.landmark ?? `${b.lat.toFixed(4)}°N, ${b.lon.toFixed(4)}°E`}
                    </p>

                    {b.notes && (
                      <p className="mt-1 text-[13px] leading-snug text-ink-soft">
                        {b.notes}
                      </p>
                    )}

                    {b.flags.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {b.flags.map((f) => (
                          <FlagBadge key={f} flag={f} lang={lang} />
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <a
                      href={mapHref}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-3.5 py-2 text-[12px] font-medium text-ink transition-colors hover:border-ink"
                    >
                      <ExternalLink size={13} aria-hidden />
                      GPS
                    </a>
                    <a
                      href="tel:112"
                      className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3.5 py-2 text-[12px] font-semibold text-paper"
                    >
                      <PhoneCall size={13} aria-hidden />
                      112
                    </a>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

