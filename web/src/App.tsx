import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { geocodeCity } from "./lib/heat";
import {
  bandMetaFor,
  CORRIDOR_ROUTES,
  fetchHourlyPass,
  hoursInWindow,
  worstBandOf,
  ZOJILA_COORDS,
  type HourlyPass,
} from "./lib/pass";
import { generatePlan, type PlanResult } from "./lib/plan";
import PassAdvisoryCard from "./components/PassAdvisoryCard";
import EmergencyShare from "./components/EmergencyShare";
import EmergencyNumbers from "./components/EmergencyNumbers";
import RescueDashboard from "./components/RescueDashboard";
import {
  detectLanguage,
  fill,
  hasSavedLanguage,
  saveLanguage,
  tr,
  type LangCode,
} from "./lib/i18n";
import { RaahiButton as Button } from "./components/ui/RaahiButton";
import {
  FieldRow,
  NumberField,
  SelectField,
  TextField,
  TimeField,
} from "./components/ui/Field";
import { spring } from "./components/ui/motion";
import { WeatherCycler } from "./components/ui/HeatPanelSkeleton";
import { RaahiPreloader } from "./components/ui/RaahiPreloader";
import { CloudShader } from "./components/ui/cloud-shader";
import { TextReveal } from "./components/ui/text-reveal";
import { skyForPassBand } from "./lib/sky";
import { SiteNav, CtaBand, SiteFooter } from "./components/site/Site";
import { HowItWorks, WhyItMatters } from "./components/site/Sections";

const VEHICLE_TYPES = [
  "Car / Sedan",
  "SUV / 4WD",
  "Heavy Truck / Bus",
  "Two-wheeler",
  "Emergency / BRO Vehicle",
] as const;

const CUSTOM_ROUTE_VALUE = "__custom__";

function parsePassengers(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 80 ? n : undefined;
}

export default function App() {
  const [view, setView] = useState<"advisor" | "rescue">(() =>
    typeof window !== "undefined" && window.location.hash === "#rescue"
      ? "rescue"
      : "advisor"
  );

  const [routeChoice, setRouteChoice] = useState<string>(CORRIDOR_ROUTES[0].label);
  const [customPlace, setCustomPlace] = useState("");
  const [vehicleType, setVehicleType] = useState<string>(VEHICLE_TYPES[0]);
  const [passengers, setPassengers] = useState("");
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("14:00");

  const [lang, setLang] = useState(detectLanguage);
  const [langIsAuto, setLangIsAuto] = useState(() => !hasSavedLanguage());
  const onLangChange = (code: LangCode) => {
    setLang(code);
    setLangIsAuto(false);
    saveLanguage(code);
  };
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === "#rescue") setView("rescue");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const switchView = (next: "advisor" | "rescue") => {
    setView(next);
    if (typeof window !== "undefined") {
      if (next === "rescue") {
        window.history.replaceState(null, "", "#rescue");
      } else if (window.location.hash === "#rescue") {
        window.history.replaceState(null, "", "#top");
      }
    }
  };

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolvedRoute, setResolvedRoute] = useState<string | null>(null);
  const [windowHours, setWindowHours] = useState<HourlyPass[]>([]);
  const [planResult, setPlanResult] = useState<PlanResult | null>(null);
  const [beaconRefresh, setBeaconRefresh] = useState(0);

  // Live condition preview for the selected corridor / custom place.
  const [livePass, setLivePass] = useState<{
    place: string;
    tempC: number;
    snowfall: number;
    bandLabel: string;
  } | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  const liveReq = useRef(0);

  useEffect(() => {
    const isCustom = routeChoice === CUSTOM_ROUTE_VALUE;
    const q = customPlace.trim();
    if (isCustom && q.length < 3) {
      setLivePass(null);
      setLiveLoading(false);
      return;
    }

    const reqId = ++liveReq.current;
    setLiveLoading(true);
    const timer = setTimeout(
      async () => {
        try {
          let lat: number = ZOJILA_COORDS.lat;
          let lon: number = ZOJILA_COORDS.lon;
          let label = routeChoice;

          if (isCustom) {
            const geo = await geocodeCity(q);
            lat = geo.lat;
            lon = geo.lon;
            label = geo.name;
          } else {
            const preset = CORRIDOR_ROUTES.find((r) => r.label === routeChoice);
            if (preset) {
              lat = preset.lat;
              lon = preset.lon;
            }
          }

          const hourly = await fetchHourlyPass(lat, lon);
          if (reqId !== liveReq.current || hourly.length === 0) return;
          const nowHour = new Date().getHours();
          const current =
            hourly.find((h) => h.hour === nowHour) ?? hourly[hourly.length - 1];
          setLivePass({
            place: label,
            tempC: current.tempC,
            snowfall: current.snowfall,
            bandLabel: bandMetaFor(current.band).label,
          });
        } catch {
          if (reqId !== liveReq.current) return;
          setLivePass(null);
        } finally {
          if (reqId === liveReq.current) setLiveLoading(false);
        }
      },
      isCustom ? 550 : 120
    );
    return () => clearTimeout(timer);
  }, [routeChoice, customPlace]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setWindowHours([]);
    setResolvedRoute(null);
    setPlanResult(null);

    const isCustom = routeChoice === CUSTOM_ROUTE_VALUE;
    if (isCustom && !customPlace.trim()) {
      setError(tr(lang, "errCityEmpty"));
      return;
    }

    setLoading(true);
    try {
      let lat: number = ZOJILA_COORDS.lat;
      let lon: number = ZOJILA_COORDS.lon;
      let routeName = routeChoice;

      if (isCustom) {
        const geo = await geocodeCity(customPlace.trim());
        lat = geo.lat;
        lon = geo.lon;
        routeName = geo.name;
      } else {
        const preset = CORRIDOR_ROUTES.find((r) => r.label === routeChoice);
        if (preset) {
          lat = preset.lat;
          lon = preset.lon;
        }
      }

      const hourly = await fetchHourlyPass(lat, lon);
      const startHour = Number(startTime.slice(0, 2));
      const endHour = Number(endTime.slice(0, 2));
      const slice = hoursInWindow(hourly, startHour, endHour);

      if (slice.length === 0) {
        setError(tr(lang, "errNoHours"));
        setLoading(false);
        return;
      }

      setResolvedRoute(routeName);
      setWindowHours(slice);

      const result = await generatePlan({
        route: routeName,
        vehicleType,
        windowStart: startTime,
        windowEnd: endTime,
        hours: slice,
        passengers: parsePassengers(passengers),
      });
      setPlanResult(result);
    } catch (err) {
      setError(
        err instanceof Error &&
          err.message.startsWith("Could not find a city")
          ? fill(tr(lang, "errCityNotFound"), { city: customPlace.trim() })
          : tr(lang, "errGeneric")
      );
    } finally {
      setLoading(false);
    }
  }

  const hasPlan = Boolean(planResult && windowHours.length > 0);
  const worstBand = windowHours.length > 0 ? worstBandOf(windowHours) : null;
  const sky = skyForPassBand(worstBand);
  const parsedPax = parsePassengers(passengers);
  const activeRouteLabel =
    resolvedRoute ??
    (routeChoice === CUSTOM_ROUTE_VALUE
      ? customPlace.trim() || "Zojila Pass"
      : routeChoice);

  useEffect(() => {
    document.body.style.background = `linear-gradient(to bottom, ${sky.skyTopColor}, ${sky.skyBottomColor})`;
    return () => {
      document.body.style.background = "";
    };
  }, [sky.skyTopColor, sky.skyBottomColor]);

  const routeOptions = [
    ...CORRIDOR_ROUTES.map((r) => ({ value: r.label, label: r.label })),
    { value: CUSTOM_ROUTE_VALUE, label: tr(lang, "formCustomPlace") },
  ];

  return (
    <div id="top" className="grain relative min-h-full overflow-x-clip">
      <RaahiPreloader lang={lang} />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background: `linear-gradient(to bottom, ${sky.skyTopColor}, ${sky.skyBottomColor})`,
        }}
      >
        <CloudShader
          className="absolute inset-0"
          speed={0.6}
          count={sky.count}
          resolutionScale={0.5}
          cloudColor={sky.cloudColor}
          skyTopColor={sky.skyTopColor}
          skyBottomColor={sky.skyBottomColor}
        />
      </div>

      <div className="relative z-10">
        <SiteNav lang={lang} onLangChange={onLangChange} />

        {/* ---------------- Hero ---------------- */}
        <section className="mx-auto max-w-6xl px-6 pt-12 lg:pt-20">
          <div className="max-w-2xl">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={spring}
            >
              <p className="text-xs font-medium uppercase tracking-[0.2em] text-ink-soft">
                {tr(lang, "heroEyebrow")}
              </p>
              <TextReveal
                as="h1"
                per="word"
                preset="fade-in-blur"
                speedReveal={1.4}
                className="mt-4 font-display text-[clamp(2.6rem,7vw,4.35rem)] leading-[0.98] text-ink [overflow-wrap:anywhere]"
              >
                {tr(lang, "heroTitle")}
              </TextReveal>
              <p className="mt-5 max-w-md text-lg leading-relaxed text-ink-soft">
                {tr(lang, "heroSub")}
              </p>

              {/* Mode switcher: Pass Advisor vs Rescue Triage Dashboard */}
              <div
                className="mt-7 inline-flex rounded-full border border-line bg-paper/75 p-1 backdrop-blur-md"
                role="tablist"
                aria-label="Raahi modes"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "advisor"}
                  onClick={() => switchView("advisor")}
                  className={
                    "rounded-full px-4 py-2 font-display text-sm transition-colors " +
                    (view === "advisor"
                      ? "bg-ink text-paper"
                      : "text-ink-soft hover:text-ink")
                  }
                >
                  {tr(lang, "tabAdvisor")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === "rescue"}
                  onClick={() => switchView("rescue")}
                  className={
                    "rounded-full px-4 py-2 font-display text-sm transition-colors " +
                    (view === "rescue"
                      ? "bg-ink text-paper"
                      : "text-ink-soft hover:text-ink")
                  }
                >
                  {tr(lang, "tabRescue")}
                </button>
              </div>
            </motion.div>
          </div>

          {view === "rescue" ? (
            <div className="max-w-3xl" id="rescue">
              <RescueDashboard lang={lang} refreshToken={beaconRefresh} />
            </div>
          ) : (
            <>
              <div className="max-w-2xl">
                <form
                  onSubmit={onSubmit}
                  className="mt-8 flex flex-col gap-5"
                  id="app"
                >
                  <SelectField
                    label={tr(lang, "formRoute")}
                    value={routeChoice}
                    onChange={setRouteChoice}
                    options={routeOptions}
                  />

                  <AnimatePresence initial={false}>
                    {routeChoice === CUSTOM_ROUTE_VALUE && (
                      <motion.div
                        key="custom-place"
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.18, ease: "easeOut" }}
                      >
                        <TextField
                          label={tr(lang, "formCustomPlace")}
                          value={customPlace}
                          onChange={setCustomPlace}
                          placeholder={tr(lang, "formCustomPlacePh")}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <div className="-mt-3 min-h-6" aria-live="polite">
                    {liveLoading ? (
                      <WeatherCycler compact lang={lang} />
                    ) : livePass ? (
                      <p className="text-sm text-ink-soft">
                        {fill(tr(lang, "passLiveSummary"), {
                          place: livePass.place,
                          temp: String(Math.round(livePass.tempC)),
                          snow: livePass.snowfall.toFixed(1),
                          band: livePass.bandLabel,
                        })}
                      </p>
                    ) : null}
                  </div>

                  <SelectField
                    label={tr(lang, "formVehicle")}
                    value={vehicleType}
                    onChange={setVehicleType}
                    options={[...VEHICLE_TYPES]}
                  />

                  <NumberField
                    label={tr(lang, "formPassengers")}
                    value={passengers}
                    onChange={setPassengers}
                    placeholder="e.g. 4"
                  />
                  <p className="-mt-3 text-[12px] leading-snug text-ink-soft">
                    {tr(lang, "formPassengersNote")}
                  </p>

                  <FieldRow>
                    <TimeField
                      label={tr(lang, "formWindowStart")}
                      value={startTime}
                      onChange={setStartTime}
                    />
                    <TimeField
                      label={tr(lang, "formWindowEnd")}
                      value={endTime}
                      onChange={setEndTime}
                    />
                  </FieldRow>

                  <div className="pt-1">
                    <Button type="submit" disabled={loading}>
                      {loading
                        ? tr(lang, "formCheckingPass")
                        : tr(lang, "formCheckPass")}
                    </Button>
                  </div>
                </form>
              </div>

              <AnimatePresence>
                {error && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={spring}
                    className="mx-auto mt-8 flex max-w-md items-center gap-3 border-t border-line pt-6 text-ink lg:mx-0"
                  >
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: "#DC2626" }}
                    />
                    <span className="text-[15px]">{error}</span>
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence>
                {loading && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="mt-12 flex justify-center"
                    aria-busy="true"
                    aria-label={tr(lang, "loadingPlan")}
                  >
                    <WeatherCycler lang={lang} />
                  </motion.div>
                )}
              </AnimatePresence>

              {hasPlan && planResult && (
                <div className="mt-10 max-w-3xl">
                  <PassAdvisoryCard
                    plan={planResult.plan}
                    source={planResult.source}
                    hours={windowHours}
                    routeName={activeRouteLabel}
                    vehicleType={vehicleType}
                    lang={lang}
                  />
                </div>
              )}

              {/* Stranded Vehicle Beacon & 112 Directory — always reachable */}
              <div className="mt-6 max-w-3xl">
                <EmergencyShare
                  routeName={activeRouteLabel}
                  vehicleType={vehicleType}
                  initialPassengers={parsedPax}
                  lang={lang}
                  onBeaconSent={() => setBeaconRefresh((n) => n + 1)}
                />
                <EmergencyNumbers
                  key={activeRouteLabel}
                  placeName={activeRouteLabel}
                  lang={lang}
                  langIsAuto={langIsAuto}
                  onLangChange={onLangChange}
                />
              </div>
            </>
          )}
        </section>

        <HowItWorks lang={lang} />
        <WhyItMatters lang={lang} />

        <CtaBand lang={lang} />
        <SiteFooter lang={lang} />
      </div>
    </div>
  );
}
