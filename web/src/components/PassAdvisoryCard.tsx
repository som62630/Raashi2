import {
  Backpack,
  CheckCircle2,
  CloudSnow,
  Eye,
  ShieldAlert,
  Snowflake,
  ThermometerSnowflake,
  TriangleAlert,
  Wind,
  type LucideIcon,
} from "lucide-react";
import {
  bandMetaFor,
  bandReason,
  passHourLabel,
  worstBandOf,
  type HourlyPass,
  type PassBand,
} from "../lib/pass";
import type { Plan } from "../lib/plan";
import { toneHex } from "../lib/tone";
import { Reveal as SiteReveal } from "./ui/Reveal";
import { tr, type LangCode } from "../lib/i18n";

type Props = {
  plan: Plan;
  source: "ai" | "fallback";
  hours: HourlyPass[];
  routeName: string;
  vehicleType: string;
  lang: LangCode;
};

const PASS_GRADIENT =
  "linear-gradient(90deg,#15803D 0%,#CA8A04 35%,#EA580C 68%,#DC2626 100%)";

const BAND_ORDER: PassBand[] = ["go", "chains", "hold", "closed"];

function bandColor(band: PassBand): string {
  switch (band) {
    case "go":
      return toneHex.safe;
    case "chains":
      return toneHex.caution;
    case "hold":
      return toneHex.hot;
    case "closed":
      return toneHex.danger;
  }
}

function bandIcon(band: PassBand): LucideIcon {
  switch (band) {
    case "go":
      return CheckCircle2;
    case "chains":
      return Snowflake;
    case "hold":
      return TriangleAlert;
    case "closed":
      return ShieldAlert;
  }
}

function bandShortText(lang: LangCode, band: PassBand): string {
  if (lang === "hi") {
    switch (band) {
      case "go":
        return "जाएँ";
      case "chains":
        return "चेन";
      case "hold":
        return "रुकें";
      case "closed":
        return "बंद";
    }
  }
  return bandMetaFor(band).short;
}

function bandLabelText(lang: LangCode, band: PassBand): string {
  if (lang === "hi") {
    switch (band) {
      case "go":
        return "जाएँ (सामान्य)";
      case "chains":
        return "स्नो चेन ज़रूरी";
      case "hold":
        return "चेकपॉइंट पर रुकें";
      case "closed":
        return "दर्रा बंद";
    }
  }
  return bandMetaFor(band).label;
}

export default function PassAdvisoryCard({
  plan,
  source,
  hours,
  routeName,
  vehicleType,
  lang,
}: Props) {
  if (hours.length === 0) return null;

  const nowHour = new Date().getHours();
  const nowIdx = hours.findIndex((h) => h.hour === nowHour);
  const current = nowIdx >= 0 ? hours[nowIdx] : hours[0];
  const worst = worstBandOf(hours);

  const maxSnow = Math.max(...hours.map((h) => h.snowfall));
  const minTemp = Math.min(...hours.map((h) => h.tempC));
  const maxTemp = Math.max(...hours.map((h) => h.tempC));
  const maxWind = Math.max(...hours.map((h) => h.windspeed));
  const minVis = Math.min(...hours.map((h) => h.visibility));

  const blocks = buildBlocks(hours);

  return (
    <div className="flex flex-col gap-3">
      <Hero
        routeName={routeName}
        vehicleType={vehicleType}
        nowTemp={current.tempC}
        minTemp={minTemp}
        maxTemp={maxTemp}
        worstBand={worst}
        reason={bandReason(hours.find((h) => h.band === worst) ?? current)}
        lang={lang}
      />

      <HourlyStrip hours={hours} nowIdx={nowIdx} lang={lang} />

      <BreakdownCard blocks={blocks} lang={lang} />

      <SiteReveal as="section" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Module
          label={tr(lang, "passSnowfall")}
          icon={CloudSnow}
          value={`${maxSnow.toFixed(1)} cm/h`}
          caption={
            maxSnow >= 5
              ? tr(lang, "passSnowClosed")
              : maxSnow >= 2
                ? tr(lang, "passSnowHold")
                : maxSnow >= 1
                  ? tr(lang, "passSnowChains")
                  : tr(lang, "passSnowClear")
          }
        >
          <SeverityScale value={Math.min(1, maxSnow / 6)} />
        </Module>

        <Module
          label={tr(lang, "passMinTemp")}
          icon={ThermometerSnowflake}
          value={`${Math.round(minTemp)}°C`}
          caption={
            minTemp <= -10
              ? tr(lang, "passTempExtreme")
              : minTemp <= -3
                ? tr(lang, "passTempIcy")
                : tr(lang, "passTempOk")
          }
        >
          <SeverityScale value={Math.min(1, Math.max(0, (2 - minTemp) / 16))} />
        </Module>

        <Module
          label={tr(lang, "passPeakWind")}
          icon={Wind}
          value={`${Math.round(maxWind)} km/h`}
          caption={
            maxWind >= 70
              ? tr(lang, "passWindClosed")
              : maxWind >= 50
                ? tr(lang, "passWindHold")
                : maxWind >= 30
                  ? tr(lang, "passWindChains")
                  : tr(lang, "passWindOk")
          }
        >
          <SeverityScale value={Math.min(1, maxWind / 80)} />
        </Module>

        <Module
          label={tr(lang, "passMinVis")}
          icon={Eye}
          value={minVis >= 1000 ? `${(minVis / 1000).toFixed(1)} km` : `${Math.round(minVis)} m`}
          caption={
            minVis < 100
              ? tr(lang, "passVisZero")
              : minVis < 200
                ? tr(lang, "passVisPoor")
                : minVis < 500
                  ? tr(lang, "passVisReduced")
                  : tr(lang, "passVisClear")
          }
        >
          <SeverityScale value={Math.min(1, Math.max(0, (1000 - minVis) / 1000))} />
        </Module>
      </SiteReveal>

      <Card>
        <CardLabel>{tr(lang, "passAdvisoryTitle")}</CardLabel>
        <div className="mt-3 flex flex-col gap-2">
          {plan.riskSummary.map((line, i) => (
            <p
              key={i}
              className={
                i === 0
                  ? "font-display text-xl leading-snug text-ink"
                  : "text-[15px] leading-relaxed text-ink-soft"
              }
            >
              {line}
            </p>
          ))}
        </div>
      </Card>

      {plan.timeline.length > 0 && (
        <Card>
          <CardLabel>{tr(lang, "passTimelineTitle")}</CardLabel>
          <ol className="mt-3 flex flex-col">
            {plan.timeline.map((item, i) => {
              const b = item.band ?? "go";
              return (
                <li
                  key={`${item.label}-${i}`}
                  className={
                    "flex flex-col gap-1 py-2.5 sm:flex-row sm:items-baseline sm:gap-4 " +
                    (i > 0 ? "border-t border-line/70" : "")
                  }
                >
                  <div className="flex shrink-0 items-center gap-2 sm:w-[155px]">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: bandColor(b) }}
                    />
                    <span className="font-display text-sm text-ink tnum">
                      {item.label}
                    </span>
                    <span className="text-[11px] font-medium uppercase tracking-wider text-ink-soft">
                      {item.action}
                    </span>
                  </div>
                  <span className="text-[14px] leading-snug text-ink-soft">
                    {item.note}
                  </span>
                </li>
              );
            })}
          </ol>
        </Card>
      )}

      <SiteReveal as="section" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Card>
          <CardLabel icon={Backpack}>{tr(lang, "passCarryTitle")}</CardLabel>
          <ul className="mt-3 flex flex-col gap-2">
            {plan.carryChecklist.map((item, i) => (
              <li key={i} className="flex items-start gap-2.5 text-[14px] leading-snug text-ink">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink-soft" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <CardLabel icon={ShieldAlert}>{tr(lang, "passStrandedTitle")}</CardLabel>
          <ol className="mt-3 flex flex-col gap-2">
            {plan.ifStranded.map((step, i) => (
              <li key={i} className="flex items-baseline gap-3 text-[14px] leading-snug text-ink">
                <span className="shrink-0 font-display text-sm text-ink-soft tnum">
                  {i + 1}.
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </Card>
      </SiteReveal>

      {source === "fallback" && (
        <p className="pt-2 text-center text-sm text-ink-soft">
          {tr(lang, "passFallback")}
        </p>
      )}

      <p className="pt-1 text-center text-[12px] text-ink-soft">
        {tr(lang, "planDataNote")}
      </p>
    </div>
  );
}

/* ---------------- 1. Hero ---------------- */

function Hero({
  routeName,
  vehicleType,
  nowTemp,
  minTemp,
  maxTemp,
  worstBand,
  reason,
  lang,
}: {
  routeName: string;
  vehicleType: string;
  nowTemp: number;
  minTemp: number;
  maxTemp: number;
  worstBand: PassBand;
  reason: string;
  lang: LangCode;
}) {
  return (
    <SiteReveal as="section" className="px-2 pb-5 pt-2 text-center">
      <p className="text-xs font-medium uppercase tracking-[0.18em] text-ink-soft">
        {vehicleType}
      </p>
      <h2 className="mt-1 font-display text-[clamp(1.4rem,4vw,2.1rem)] leading-tight text-ink">
        {routeName}
      </h2>
      <p
        className="font-display font-extralight leading-[1.05] text-ink tnum"
        style={{ fontSize: "clamp(4.75rem,15vw,7.75rem)" }}
      >
        {Math.round(nowTemp)}°
      </p>
      <p className="mt-1 inline-flex items-center justify-center gap-2 font-display text-xl text-ink">
        <span
          className="h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: bandColor(worstBand) }}
        />
        {bandLabelText(lang, worstBand)}
      </p>
      <p className="mt-1 text-[14px] text-ink-soft">{reason}</p>
      <p className="mt-1 text-[15px] text-ink tnum">
        H:{Math.round(maxTemp)}°&nbsp;&nbsp;L:{Math.round(minTemp)}°
      </p>
    </SiteReveal>
  );
}

/* ---------------- 2. Hourly strip ---------------- */

function HourlyStrip({
  hours,
  nowIdx,
  lang,
}: {
  hours: HourlyPass[];
  nowIdx: number;
  lang: LangCode;
}) {
  return (
    <SiteReveal as="section">
      <Card>
        <CardLabel>{tr(lang, "passHourlyStrip")}</CardLabel>
        <div className="-mx-1 mt-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {hours.map((h, i) => {
            const Icon = bandIcon(h.band);
            const isNow = i === nowIdx;
            return (
              <div
                key={h.time}
                className="flex w-[64px] shrink-0 flex-col items-center gap-1.5 rounded-xl py-1.5"
              >
                <span
                  className={
                    "text-[11px] tnum " +
                    (isNow ? "font-semibold text-ink" : "text-ink-soft")
                  }
                >
                  {isNow
                    ? tr(lang, "planNow")
                    : passHourLabel(h.hour).toUpperCase()}
                </span>
                <Icon size={18} strokeWidth={2} color="#191512" />
                <span className="text-[14px] font-medium text-ink tnum">
                  {Math.round(h.tempC)}°
                </span>
                <span className="text-[11px] text-ink-soft tnum">
                  {h.snowfall.toFixed(1)} cm
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: bandColor(h.band) }}
                  />
                  {bandShortText(lang, h.band)}
                </span>
              </div>
            );
          })}
        </div>
      </Card>
    </SiteReveal>
  );
}

/* ---------------- 3. Window Breakdown ---------------- */

type Block = {
  startHour: number;
  endHour: number;
  band: PassBand;
  minTemp: number;
  maxSnow: number;
};

function buildBlocks(hours: HourlyPass[]): Block[] {
  if (hours.length === 0) return [];
  const blocks: Block[] = [];
  let startIdx = 0;
  let band = hours[0].band;

  const push = (fromIdx: number, toIdx: number, b: PassBand) => {
    const slice = hours.slice(fromIdx, toIdx + 1);
    blocks.push({
      startHour: hours[fromIdx].hour,
      endHour: (hours[toIdx].hour + 1) % 24,
      band: b,
      minTemp: Math.min(...slice.map((h) => h.tempC)),
      maxSnow: Math.max(...slice.map((h) => h.snowfall)),
    });
  };

  for (let i = 1; i < hours.length; i++) {
    if (hours[i].band !== band) {
      push(startIdx, i - 1, band);
      startIdx = i;
      band = hours[i].band;
    }
  }
  push(startIdx, hours.length - 1, band);
  return blocks;
}

function BreakdownCard({ blocks, lang }: { blocks: Block[]; lang: LangCode }) {
  return (
    <SiteReveal as="section">
      <Card>
        <CardLabel>{tr(lang, "passBreakdown")}</CardLabel>
        <div className="mt-1 flex flex-col">
          {blocks.map((b, i) => {
            const Icon = bandIcon(b.band);
            const idx = BAND_ORDER.indexOf(b.band);
            const pct = ((idx + 1) / BAND_ORDER.length) * 100;
            return (
              <div
                key={i}
                className={
                  "flex items-center gap-3 py-3 " +
                  (i > 0 ? "border-t border-line/70" : "")
                }
              >
                <span className="w-[104px] shrink-0 text-[13px] text-ink tnum">
                  {passHourLabel(b.startHour).toUpperCase()}–
                  {passHourLabel(b.endHour).toUpperCase()}
                </span>
                <Icon size={17} strokeWidth={2} color="#191512" />
                <span className="w-16 shrink-0 text-[12px] font-medium text-ink">
                  {bandShortText(lang, b.band)}
                </span>
                <div className="relative h-[6px] flex-1 overflow-hidden rounded-full bg-ink/10">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${pct}%`,
                      background: PASS_GRADIENT,
                    }}
                  />
                </div>
                <span className="w-20 shrink-0 text-right text-[13px] text-ink-soft tnum">
                  {b.maxSnow.toFixed(1)} cm/h
                </span>
              </div>
            );
          })}
        </div>
      </Card>
    </SiteReveal>
  );
}

/* ---------------- Shared Card / Module ---------------- */

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[22px] border border-line bg-paper/75 p-5 backdrop-blur-md">
      {children}
    </div>
  );
}

function CardLabel({
  icon: Icon,
  children,
}: {
  icon?: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-ink-soft">
      {Icon && <Icon size={13} strokeWidth={2.25} color="#191512" />}
      {children}
    </p>
  );
}

function Module({
  label,
  icon: Icon,
  value,
  caption,
  children,
}: {
  label: string;
  icon: LucideIcon;
  value: string;
  caption: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col rounded-[22px] border border-line bg-paper/75 p-4 backdrop-blur-md">
      <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-ink-soft">
        <Icon size={13} strokeWidth={2.25} color="#191512" />
        {label}
      </p>
      <p className="mt-2 font-display text-[30px] font-light leading-none text-ink tnum">
        {value}
      </p>
      <p className="mt-1.5 text-[13px] leading-snug text-ink-soft">{caption}</p>
      {children && <div className="mt-auto pt-3">{children}</div>}
    </div>
  );
}

function SeverityScale({ value }: { value: number }) {
  return (
    <div
      className="relative h-[6px] rounded-full"
      style={{ background: PASS_GRADIENT }}
    >
      <div
        className="absolute top-1/2 h-[14px] w-[14px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper bg-ink shadow"
        style={{ left: `${Math.min(96, Math.max(4, value * 100))}%` }}
      />
    </div>
  );
}

