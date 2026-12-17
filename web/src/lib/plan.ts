// Raahi — corridor advisory API client.
// POSTs computed hourly pass data to the generatePlan Lambda when VITE_PLAN_URL
// is configured; falls back cleanly to deterministic corridor rules otherwise.

import {
  bandMetaFor,
  passHourLabel,
  peakDangerWindow,
  worstBandOf,
  type HourlyPass,
  type PassBand,
} from "./pass";

export type TimelineBlock = {
  label: string;
  action: string; // Go | Chains | Hold | Closed
  band: PassBand;
  note: string;
};

export type Plan = {
  verdict: string;
  band: PassBand;
  riskSummary: string[];
  timeline: TimelineBlock[];
  carryChecklist: string[];
  ifStranded: string[];
};

export type PlanResult = {
  plan: Plan;
  source: "ai" | "fallback";
};

const PLAN_URL = import.meta.env.VITE_PLAN_URL as string | undefined;

export async function generatePlan(args: {
  route: string;
  vehicleType: string;
  windowStart: string;
  windowEnd: string;
  hours: HourlyPass[];
  passengers?: number;
}): Promise<PlanResult> {
  if (!PLAN_URL) {
    return {
      plan: buildFallbackPlan(args),
      source: "fallback",
    };
  }

  const payload = {
    route: args.route,
    vehicleType: args.vehicleType,
    windowStart: args.windowStart,
    windowEnd: args.windowEnd,
    ...(typeof args.passengers === "number" &&
    Number.isInteger(args.passengers) &&
    args.passengers >= 1 &&
    args.passengers <= 80
      ? { passengers: args.passengers }
      : {}),
    hourly: args.hours.map((h) => ({
      hour: h.hour,
      tempC: Math.round(h.tempC * 10) / 10,
      snowfall: Math.round(h.snowfall * 10) / 10,
      windspeed: Math.round(h.windspeed),
      visibility: Math.round(h.visibility),
      band: h.band,
    })),
  };

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error("Plan request timed out.")),
    25000
  );

  try {
    const res = await fetch(PLAN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Plan service error (${res.status})`);
    const data = (await res.json()) as PlanResult;
    if (!data?.plan?.riskSummary?.length) {
      throw new Error("Plan service returned an incomplete plan.");
    }
    return data;
  } catch {
    // Graceful fallback: live weather numbers are still accurate.
    return {
      plan: buildFallbackPlan(args),
      source: "fallback",
    };
  } finally {
    clearTimeout(timeout);
  }
}

function actionForBand(band: PassBand): string {
  switch (band) {
    case "go":
      return "Go";
    case "chains":
      return "Chains";
    case "hold":
      return "Hold";
    case "closed":
      return "Closed";
  }
}

export function buildFallbackPlan(args: {
  route: string;
  vehicleType: string;
  hours: HourlyPass[];
  passengers?: number;
}): Plan {
  const { route, vehicleType, hours, passengers } = args;
  const worst = worstBandOf(hours);
  const peak = peakDangerWindow(hours);
  const meta = bandMetaFor(worst);

  const maxSnow = Math.max(...hours.map((h) => h.snowfall));
  const minTemp = Math.min(...hours.map((h) => h.tempC));
  const maxWind = Math.max(...hours.map((h) => h.windspeed));
  const minVis = Math.min(...hours.map((h) => h.visibility));

  const goHours = hours.filter((h) => h.band === "go");
  const passableHours = hours.filter(
    (h) => h.band === "go" || h.band === "chains"
  );

  const line1 =
    worst === "closed"
      ? `${route}: Pass Closed conditions — peak ${maxSnow.toFixed(1)} cm/hr snow, ${Math.round(maxWind)} km/h wind, min visibility ${Math.round(minVis)} m.`
      : worst === "hold"
        ? `${route}: Hold at checkpoint${peak ? ` (${passHourLabel(peak.startHour)}–${passHourLabel(peak.endHour % 24)})` : ""} — snowfall up to ${maxSnow.toFixed(1)} cm/hr and temperatures down to ${minTemp.toFixed(1)}°C.`
        : worst === "chains"
          ? `${route}: Chains required — ${maxSnow.toFixed(1)} cm/hr snowfall and ${minTemp.toFixed(1)}°C icing risk.`
          : `${route}: Conditions within Go thresholds (min ${minTemp.toFixed(1)}°C, max wind ${Math.round(maxWind)} km/h).`;

  const isTwoWheeler = /two-wheeler|bike|motorcycle/i.test(vehicleType);
  const isHeavy = /truck|bus|heavy/i.test(vehicleType);
  const line2 = isTwoWheeler
    ? `Two-wheelers face severe black-ice and wind-chill exposure at ${minTemp.toFixed(1)}°C — do not cross under Chains, Hold, or Closed bands.`
    : isHeavy
      ? `For a ${vehicleType}, inspect axle snow chains and air-brake antifreeze at Sonamarg/Drass checkposts before starting steep climbs.`
      : `For a ${vehicleType}, carry fitted snow chains and use low-gear engine braking on frozen stretches near ${minTemp.toFixed(1)}°C.`;

  const line3 =
    goHours.length > 0
      ? `Safest crossing window: ${passHourLabel(goHours[0].hour)}–${passHourLabel((goHours[goHours.length - 1].hour + 1) % 24)} when visibility and snowfall stay clear.`
      : passableHours.length > 0
        ? `Only proceed during ${passHourLabel(passableHours[0].hour)}–${passHourLabel((passableHours[passableHours.length - 1].hour + 1) % 24)} with snow chains fitted.`
        : `No safe crossing window in these hours — wait for BRO snow clearance and checkpoint clearance before entering.`;

  const line4 = passengers
    ? `With ${passengers} passenger(s) on board, keep fuel above 75%, pack thermal blankets and water, and use the Stranded Beacon below if traffic halts.`
    : `Top up fuel above 75% before leaving Sonamarg or Drass, obey J&K Police / BRO gate timings, and keep the Stranded Beacon ready.`;

  const timeline: TimelineBlock[] = hours.map((h) => ({
    label: `${passHourLabel(h.hour)}–${passHourLabel((h.hour + 1) % 24)}`,
    action: actionForBand(h.band),
    band: h.band,
    note: `${bandMetaFor(h.band).label} · ${h.tempC.toFixed(1)}°C, ${h.snowfall.toFixed(1)} cm/hr snow, ${Math.round(h.windspeed)} km/h wind, ${Math.round(h.visibility)} m vis.`,
  }));

  return {
    verdict: meta.label,
    band: worst,
    riskSummary: [line1, line2, line3, line4],
    timeline,
    carryChecklist: [
      "Fitted snow chains & tow strap",
      "Fuel tank at 75%+ before checkpoint",
      "Thermal blankets & extra warm layers",
      "Drinking water, dry rations & power bank",
      "First-aid kit, torch & compact shovel",
    ],
    ifStranded: [
      "Stay inside the vehicle and keep hazard lights visible during snow.",
      "Clear snow from around the exhaust pipe before running the cabin heater.",
      "Run the engine intermittently (10 min per hour) to conserve fuel and heat.",
      "Send your Stranded Beacon GPS + triage flags below, or dial 112.",
    ],
  };
}
