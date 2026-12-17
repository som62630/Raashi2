import { useEffect, useRef, useState } from "react";
import {
  Baby,
  Check,
  Copy,
  Fuel,
  HeartPulse,
  LoaderCircle,
  LocateFixed,
  MapPin,
  MessageCircle,
  MessageSquareText,
  RotateCcw,
  Siren,
  UserRound,
} from "lucide-react";
import { tr, fill, trackDesc, expandHint, type LangCode } from "../lib/i18n";
import {
  computePriorityScore,
  createTracker,
  newSessionId,
  trackLink,
  trackingEnabled,
  type Tracker,
  type TriageFlag,
} from "../lib/tracking";
import { nearestCorridorLandmark, ZOJILA_COORDS } from "../lib/pass";
import { distanceMeters, reverseArea } from "../lib/area";
import { LocationMap } from "./ui/expand-map";
import { RaahiButton } from "./ui/RaahiButton";

type Props = {
  routeName: string;
  vehicleType: string;
  initialPassengers?: number;
  lang: LangCode;
  onBeaconSent?: () => void;
};

type Phase =
  | { kind: "idle" }
  | { kind: "locating" }
  | { kind: "ready"; lat: number; lon: number; copied: boolean }
  | { kind: "failed"; reasonKey: "emgNoGeo" | "emgDenied" | "emgFixFail" };

function formatCoordinates(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? "E" : "W"}`;
}

function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

const FLAG_OPTIONS: {
  id: TriageFlag;
  labelKey: "triageMedical" | "triageInfant" | "triageElderly" | "triageLowFuel";
  icon: typeof HeartPulse;
}[] = [
  { id: "medical", labelKey: "triageMedical", icon: HeartPulse },
  { id: "infant", labelKey: "triageInfant", icon: Baby },
  { id: "elderly", labelKey: "triageElderly", icon: UserRound },
  { id: "lowFuel", labelKey: "triageLowFuel", icon: Fuel },
];

export default function EmergencyShare({
  routeName,
  vehicleType,
  initialPassengers,
  lang,
  onBeaconSent,
}: Props) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [area, setArea] = useState<string | null>(null);
  const [passengers, setPassengers] = useState<number>(
    initialPassengers && initialPassengers >= 1 ? initialPassengers : 2
  );
  const [flags, setFlags] = useState<TriageFlag[]>([]);
  const [notes, setNotes] = useState("");

  const lastGeocode = useRef<{
    lat: number;
    lon: number;
    at: number;
    lang: LangCode;
  } | null>(null);
  const geocodeBusy = useRef(false);
  const watchId = useRef<number | null>(null);
  const tracker = useRef<Tracker | null>(null);
  const sessionId = useRef<string | null>(null);

  useEffect(() => {
    if (initialPassengers && initialPassengers >= 1) {
      setPassengers(initialPassengers);
    }
  }, [initialPassengers]);

  function stopWatch() {
    if (watchId.current != null) {
      navigator.geolocation.clearWatch(watchId.current);
      watchId.current = null;
    }
    tracker.current?.stop();
    tracker.current = null;
  }

  useEffect(() => {
    const onHide = (e: PageTransitionEvent) => {
      if (!e.persisted) stopWatch();
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      stopWatch();
    };
  }, []);

  // Whenever triage flags/passengers/notes change while beacon is active, re-report.
  useEffect(() => {
    if (phase.kind !== "ready" || !tracker.current) return;
    tracker.current.report(phase.lat, phase.lon, undefined, {
      vehicleType,
      passengers,
      flags,
      notes,
    });
    onBeaconSent?.();
  }, [passengers, flags, notes, vehicleType]);

  function toggleFlag(flag: TriageFlag) {
    setFlags((prev) =>
      prev.includes(flag) ? prev.filter((f) => f !== flag) : [...prev, flag]
    );
  }

  function startWithCoords(lat: number, lon: number, accuracy?: number) {
    if (!sessionId.current) sessionId.current = newSessionId();
    if (!tracker.current) {
      tracker.current = createTracker(sessionId.current, {
        vehicleType,
        passengers,
        flags,
        notes,
      });
    }
    tracker.current.report(lat, lon, accuracy, {
      vehicleType,
      passengers,
      flags,
      notes,
    });
    setPhase({ kind: "ready", lat, lon, copied: false });
    onBeaconSent?.();
  }

  function locate() {
    if (!("geolocation" in navigator)) {
      setPhase({ kind: "failed", reasonKey: "emgNoGeo" });
      return;
    }
    setPhase({ kind: "locating" });
    lastGeocode.current = null;
    stopWatch();
    sessionId.current = newSessionId();
    tracker.current = createTracker(sessionId.current, {
      vehicleType,
      passengers,
      flags,
      notes,
    });

    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        startWithCoords(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy
        );
      },
      (err) =>
        setPhase((prev) =>
          prev.kind === "ready"
            ? prev
            : {
                kind: "failed",
                reasonKey:
                  err.code === err.PERMISSION_DENIED
                    ? "emgDenied"
                    : "emgFixFail",
              }
        ),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  }

  const readyLat = phase.kind === "ready" ? phase.lat : null;
  const readyLon = phase.kind === "ready" ? phase.lon : null;
  useEffect(() => {
    if (readyLat == null || readyLon == null || geocodeBusy.current) return;
    const last = lastGeocode.current;
    if (last && last.lang === lang) {
      const moved = distanceMeters(last.lat, last.lon, readyLat, readyLon);
      const waited = Date.now() - last.at;
      if (moved <= 150 || waited < 30_000) return;
    }
    geocodeBusy.current = true;
    lastGeocode.current = { lat: readyLat, lon: readyLon, at: Date.now(), lang };
    reverseArea(readyLat, readyLon, lang)
      .then((label) => {
        if (label) setArea(label);
      })
      .finally(() => {
        geocodeBusy.current = false;
      });
  }, [readyLat, readyLon, lang]);

  const landmark =
    phase.kind === "ready"
      ? nearestCorridorLandmark(phase.lat, phase.lon)
      : null;

  const mapsLink =
    phase.kind === "ready"
      ? `https://maps.google.com/?q=${phase.lat.toFixed(5)},${phase.lon.toFixed(5)}`
      : null;
  const liveLink =
    mapsLink && sessionId.current ? trackLink(sessionId.current) : null;

  const priorityScore = computePriorityScore(flags, passengers);
  const flagSummary =
    flags.length > 0
      ? flags.map((f) => tr(lang, FLAG_OPTIONS.find((o) => o.id === f)!.labelKey)).join(", ")
      : tr(lang, "triageNone");

  const locBlock = mapsLink
    ? `${landmark ? `${landmark}\n` : area ? `${area}\n` : ""}${mapsLink}${liveLink ? `\nLive: ${liveLink}` : ""}`
    : fill(tr(lang, "emgNoLoc"), { city: routeName });

  const msg =
    `SOS — ${routeName}\n` +
    `${vehicleType} · ${passengers} pax · Priority ${priorityScore}\n` +
    `Flags: ${flagSummary}\n` +
    (notes.trim() ? `Note: ${notes.trim()}\n` : "") +
    `Location:\n${locBlock}`;

  const waHref = `https://wa.me/?text=${encodeURIComponent(msg)}`;
  const smsHref = `sms:?${isIOS() ? "&" : ""}body=${encodeURIComponent(msg)}`;

  async function copyLink() {
    if (phase.kind !== "ready") return;
    try {
      await navigator.clipboard.writeText(msg);
    } catch {
      /* ignore */
    }
    setPhase({ ...phase, copied: true });
  }

  return (
    <section
      aria-label={tr(lang, "emgAriaShare")}
      className="glass-card mt-6 overflow-hidden rounded-2xl p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold text-ink">
          <Siren size={18} strokeWidth={2} className="shrink-0 text-black" aria-hidden />
          {tr(lang, "emgTitle")}
        </h3>
        <span className="rounded-full border border-line bg-paper/70 px-3 py-0.5 text-[11px] font-medium text-ink tnum">
          {tr(lang, "triagePriority")}: {priorityScore}
        </span>
      </div>
      <p className="mt-1 text-[13px] leading-snug text-ink-soft">
        {trackingEnabled ? trackDesc(lang) : tr(lang, "emgDesc")}
      </p>

      {/* Triage details */}
      <div className="mt-4 flex flex-col gap-3 rounded-xl border border-white/55 bg-white/30 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="text-[12px] font-medium uppercase tracking-[0.12em] text-ink-soft">
            {tr(lang, "triagePassengers")}
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPassengers((p) => Math.max(1, p - 1))}
              className="h-7 w-7 rounded-full border border-line bg-paper/80 text-sm font-semibold text-ink"
              aria-label="Decrease passengers"
            >
              -
            </button>
            <span className="w-7 text-center font-display text-base text-ink tnum">
              {passengers}
            </span>
            <button
              type="button"
              onClick={() => setPassengers((p) => Math.min(80, p + 1))}
              className="h-7 w-7 rounded-full border border-line bg-paper/80 text-sm font-semibold text-ink"
              aria-label="Increase passengers"
            >
              +
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {FLAG_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = flags.includes(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => toggleFlag(opt.id)}
                className={
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors " +
                  (active
                    ? "border-ink bg-ink text-paper"
                    : "border-white/60 bg-white/45 text-ink hover:border-ink")
                }
              >
                <Icon size={13} strokeWidth={2} aria-hidden />
                {tr(lang, opt.labelKey)}
              </button>
            );
          })}
        </div>

        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value.slice(0, 140))}
          placeholder={tr(lang, "triageNotePh")}
          className="w-full rounded-lg border border-line bg-paper/70 px-3 py-2 text-[13px] text-ink placeholder:text-ink-soft/70"
        />
      </div>

      {phase.kind === "idle" && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <RaahiButton onClick={locate}>
            <span className="inline-flex items-center gap-2">
              <LocateFixed size={16} strokeWidth={2} aria-hidden />
              {tr(lang, "emgShare")}
            </span>
          </RaahiButton>
        </div>
      )}

      {phase.kind === "locating" && (
        <p className="mt-4 flex items-center gap-2 text-[13px] text-ink-soft" role="status">
          <LoaderCircle size={16} strokeWidth={2} className="animate-spin text-black" aria-hidden />
          {tr(lang, "emgLocating")}
        </p>
      )}

      {phase.kind === "ready" && (
        <div className="mt-6 flex flex-col gap-6">
          <div className="flex flex-col items-center gap-4">
            <p className="text-center text-xs font-medium uppercase tracking-[0.2em] text-ink-soft">
              {tr(lang, "emgYourLocation")}
            </p>
            <LocationMap
              className="w-full"
              location={landmark ?? area ?? routeName}
              coordinates={formatCoordinates(phase.lat, phase.lon)}
              hint={expandHint(lang)}
            />
            {area && (
              <p className="-mt-2 text-[10px] text-ink-soft/70">
                Area © OpenStreetMap contributors
              </p>
            )}
          </div>
          <div className="min-w-0">
            <p className="rounded-xl border border-white/50 bg-white/25 p-4 text-[13px] leading-relaxed whitespace-pre-line break-words text-ink">
              {msg}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <a
                href={waHref}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-center gap-2 rounded-full bg-[#25D366] px-4 py-3 text-center font-display text-sm font-semibold text-white"
              >
                <MessageCircle size={16} strokeWidth={2} aria-hidden />
                {tr(lang, "emgWa")}
              </a>
              <a
                href={smsHref}
                className="flex items-center justify-center gap-2 rounded-full bg-ink px-4 py-3 text-center font-display text-sm font-semibold text-white"
              >
                <MessageSquareText size={16} strokeWidth={2} aria-hidden />
                {tr(lang, "emgSms")}
              </a>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={copyLink}
                className="flex items-center justify-center gap-2 rounded-full border border-white/55 bg-white/25 px-4 py-2.5 font-display text-sm font-semibold text-ink"
              >
                {phase.copied ? (
                  <Check size={16} strokeWidth={2} className="text-black" aria-hidden />
                ) : (
                  <Copy size={16} strokeWidth={2} className="text-black" aria-hidden />
                )}
                {phase.copied ? tr(lang, "emgCopied") : tr(lang, "emgCopy")}
              </button>
              <button
                type="button"
                onClick={() => {
                  stopWatch();
                  setPhase({ kind: "idle" });
                  onBeaconSent?.();
                }}
                className="flex items-center justify-center gap-2 rounded-full border border-white/55 bg-white/25 px-4 py-2.5 font-display text-sm font-semibold text-ink"
              >
                {tr(lang, "triageStopBeacon")}
              </button>
            </div>
          </div>
        </div>
      )}

      {phase.kind === "failed" && (
        <div className="mt-4">
          <p className="text-[13px] text-ink-soft">{tr(lang, phase.reasonKey)}</p>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <a
              href={smsHref}
              className="flex items-center justify-center gap-2 rounded-xl bg-ink px-4 py-3 text-center font-display text-sm font-semibold text-white"
            >
              <MessageSquareText size={16} strokeWidth={2} aria-hidden />
              {tr(lang, "emgNoGps")}
            </a>
            <button
              type="button"
              onClick={locate}
              className="flex items-center justify-center gap-2 rounded-xl border border-white/55 bg-white/25 px-4 py-3 font-display text-sm font-semibold text-ink"
            >
              <RotateCcw size={16} strokeWidth={2} className="text-black" aria-hidden />
              {tr(lang, "emgRetry")}
            </button>
            <button
              type="button"
              onClick={() =>
                startWithCoords(ZOJILA_COORDS.lat, ZOJILA_COORDS.lon, 25)
              }
              className="flex items-center justify-center gap-2 rounded-xl border border-white/55 bg-white/25 px-4 py-3 font-display text-sm font-semibold text-ink"
            >
              <MapPin size={16} strokeWidth={2} className="text-black" aria-hidden />
              {tr(lang, "triageUseZeroPoint")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
