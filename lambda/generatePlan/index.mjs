// Raahi — generatePlan Lambda (API Gateway HTTP API). Node 20 runtime.
//
// Request (POST JSON):
//   { route, vehicleType, windowStart, windowEnd, passengers?, hourly: [...] }
//
// Response (200 JSON):
//   { plan: PassPlan, source: "ai" | "fallback" }
//
// PassPlan shape:
//   {
//     verdict: "Go" | "Chains Required" | "Hold at Checkpoint" | "Pass Closed",
//     band: "go" | "chains" | "hold" | "closed",
//     riskSummary: string[4],
//     timeline: [{ label, action, band, note }],
//     carryChecklist: string[5],
//     ifStranded: string[]
//   }

import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from "@aws-sdk/client-bedrock-runtime";

const MODEL_ID = "amazon.nova-lite-v1:0";
const REGION = process.env.AWS_REGION || "us-east-1";
const bedrock = new BedrockRuntimeClient({ region: REGION });

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "Content-Type": "application/json",
};

const BAND_ORDER = ["go", "chains", "hold", "closed"];

const BAND_META = {
  go: { label: "Go", action: "Go" },
  chains: { label: "Chains Required", action: "Chains" },
  hold: { label: "Hold at Checkpoint", action: "Hold" },
  closed: { label: "Pass Closed", action: "Closed" },
};

const THRESHOLDS = {
  snowfall: { chains: 1, hold: 2, closed: 5 },
  tempC: { chains: -3, hold: -6, closed: -10 },
  windspeed: { chains: 30, hold: 50, closed: 70 },
  visibility: { go: 500, chains: 200, hold: 100 },
};

const SYSTEM_PROMPT =
  "You are a mountain-pass safety advisor for Zojila Pass and high-altitude Himalayan corridors. " +
  "Write in simple, direct, plain sentences for drivers and checkpoint officers. " +
  "No jargon, no markdown, no extra sections. Never invent weather numbers — use only the hourly table given.";

export const handler = async (event) => {
  const method =
    event?.requestContext?.http?.method ?? event?.httpMethod ?? "POST";

  if (method === "OPTIONS") {
    return { statusCode: 200, headers: CORS, body: "" };
  }

  let input = {};
  try {
    input = event?.body ? JSON.parse(event.body) : {};
  } catch {
    return resp(400, { error: "Invalid JSON body" });
  }

  const route = str(input.route) || "Zojila Pass (Ranga Morh → Zero Point)";
  const vehicleType = str(input.vehicleType) || "Car / Sedan";
  const windowStart = str(input.windowStart) || "";
  const windowEnd = str(input.windowEnd) || "";
  const passengersRaw = toFiniteNumber(input.passengers);
  const passengers =
    passengersRaw != null &&
    Number.isInteger(passengersRaw) &&
    passengersRaw >= 1 &&
    passengersRaw <= 80
      ? passengersRaw
      : null;

  const rawHourly = Array.isArray(input.hourly) ? input.hourly : [];
  if (rawHourly.length === 0) {
    return resp(400, { error: "No hourly pass data provided." });
  }

  const hourly = rawHourly.map((h) => {
    const tempC = toFiniteNumber(h?.tempC) ?? 0;
    const snowfall = toFiniteNumber(h?.snowfall) ?? 0;
    const windspeed = toFiniteNumber(h?.windspeed) ?? 0;
    const visibility = toFiniteNumber(h?.visibility) ?? 9999;
    const hour = Number.isFinite(Number(h?.hour)) ? Number(h.hour) : 0;
    const computedBand = passabilityScore(tempC, snowfall, windspeed, visibility);
    const band = BAND_ORDER.includes(h?.band ?? h?.score)
      ? h?.band ?? h?.score
      : computedBand;
    return { hour, tempC, snowfall, windspeed, visibility, band };
  });

  const peak = peakDangerWindow(hourly);
  const worstBand = worstBandOf(hourly);

  try {
    const plan = await generateWithNova({
      route,
      vehicleType,
      passengers,
      windowStart,
      windowEnd,
      hourly,
      peak,
      worstBand,
    });
    return resp(200, { plan, source: "ai" });
  } catch (err) {
    console.error("Bedrock/plan generation failed, using fallback:", err);
    const plan = fallbackPlan({
      route,
      vehicleType,
      passengers,
      hourly,
      peak,
      worstBand,
    });
    return resp(200, { plan, source: "fallback" });
  }
};

// ---------------------------------------------------------------------------
// Nova Lite
// ---------------------------------------------------------------------------

async function generateWithNova({
  route,
  vehicleType,
  passengers,
  windowStart,
  windowEnd,
  hourly,
  peak,
  worstBand,
}) {
  const table = hourly
    .map(
      (h) =>
        `${hourLabel(h.hour)}: ${h.tempC.toFixed(1)}C, snow ${h.snowfall.toFixed(1)} cm/hr, wind ${Math.round(h.windspeed)} km/h, vis ${Math.round(h.visibility)} m -> ${BAND_META[h.band].label}`
    )
    .join("\n");

  const verdictLabel = BAND_META[worstBand].label;

  const userPrompt = [
    `Corridor: ${route}.`,
    `Vehicle: ${vehicleType}${passengers ? ` (${passengers} passengers)` : ""}.`,
    `Planned crossing window: ${windowStart || "start"} to ${windowEnd || "end"}.`,
    `Overall worst status in window: ${verdictLabel} (band: "${worstBand}").`,
    ``,
    `Hourly pass conditions:`,
    table,
    ``,
    peak
      ? `Worst window: ${hourLabel(peak.startHour)} to ${hourLabel(peak.endHour)} (${BAND_META[peak.worstBand].label}).`
      : `All selected hours are within Go thresholds.`,
    ``,
    `Write a pass-safety advisory for THIS driver. Return ONLY valid JSON (no markdown, no code fences) with this exact shape:`,
    `{`,
    `  "verdict": "${verdictLabel}",`,
    `  "band": "${worstBand}",`,
    `  "riskSummary": ["line 1", "line 2", "line 3", "line 4"],`,
    `  "timeline": [{"label":"8am-10am","action":"Go|Chains|Hold|Closed","band":"go|chains|hold|closed","note":"short concrete note"}],`,
    `  "carryChecklist": ["item 1","item 2","item 3","item 4","item 5"],`,
    `  "ifStranded": ["step 1","step 2","step 3","step 4"]`,
    `}`,
    `Rules:`,
    `- riskSummary: exactly 4 crisp, practical lines referencing the actual route, vehicle (${vehicleType}), snowfall/wind/temp numbers, and checkpoint guidance.`,
    `- Line 1 MUST state the verdict for ${route} and name the worst hours if any.`,
    `- Line 2 MUST advise specifically for a ${vehicleType} (clearance, snow chains, black ice, or two-wheeler exposure).`,
    `- Line 3 MUST name the safest hour(s) to cross or state clearly not to enter.`,
    `- Line 4 MUST give checkpoint / fuel / emergency-prep guidance${passengers ? ` for ${passengers} passengers` : ""}.`,
    `- timeline: cover the full window (${windowStart || "start"} to ${windowEnd || "end"}) in 1-2 hour blocks; every block must reflect the hourly band above.`,
    `- carryChecklist: exactly 5 essential items for crossing this corridor today.`,
    `- ifStranded: 4 concrete survival and rescue steps (stay with vehicle, exhaust pipe clear, conserve fuel, send Stranded Beacon / call 112).`,
    `- No text outside the JSON.`,
  ].join("\n");

  const payload = {
    system: [{ text: SYSTEM_PROMPT }],
    messages: [{ role: "user", content: [{ text: userPrompt }] }],
    inferenceConfig: { maxTokens: 1400, temperature: 0.35, topP: 0.9 },
  };

  const command = new InvokeModelCommand({
    modelId: MODEL_ID,
    contentType: "application/json",
    accept: "application/json",
    body: JSON.stringify(payload),
  });

  const out = await bedrock.send(command);
  const decoded = JSON.parse(new TextDecoder().decode(out.body));
  const text = decoded?.output?.message?.content?.[0]?.text ?? "";

  const plan = parsePlan(text, worstBand);
  if (!plan) throw new Error("Could not parse a valid pass plan from Nova output");
  return plan;
}

function parsePlan(text, fallbackBand) {
  if (!text) return null;
  const cleaned = text.replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;

  let obj;
  try {
    obj = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }

  const band = BAND_ORDER.includes(obj.band) ? obj.band : fallbackBand;
  const verdict = str(obj.verdict) || BAND_META[band].label;
  const riskSummary = asStringArray(obj.riskSummary).slice(0, 4);
  const carryChecklist = asStringArray(obj.carryChecklist).slice(0, 5);
  const ifStranded = asStringArray(obj.ifStranded).slice(0, 5);
  const timeline = Array.isArray(obj.timeline)
    ? obj.timeline
        .map((t) => {
          const tb = BAND_ORDER.includes(t?.band) ? t.band : band;
          return {
            label: str(t?.label),
            action: str(t?.action) || BAND_META[tb].action,
            band: tb,
            note: str(t?.note),
          };
        })
        .filter((t) => t.label || t.note)
    : [];

  if (
    riskSummary.length < 2 ||
    timeline.length < 1 ||
    carryChecklist.length < 3 ||
    ifStranded.length < 2
  ) {
    return null;
  }

  return { verdict, band, riskSummary, timeline, carryChecklist, ifStranded };
}

// ---------------------------------------------------------------------------
// Deterministic fallback — never leaves the user with a blank screen
// ---------------------------------------------------------------------------

function fallbackPlan({ route, vehicleType, passengers, hourly, peak, worstBand }) {
  const maxSnow = Math.max(...hourly.map((h) => h.snowfall));
  const minTemp = Math.min(...hourly.map((h) => h.tempC));
  const maxWind = Math.max(...hourly.map((h) => h.windspeed));
  const minVis = Math.min(...hourly.map((h) => h.visibility));

  const goHours = hourly.filter((h) => h.band === "go");
  const chainOrBetter = hourly.filter((h) => h.band === "go" || h.band === "chains");

  const line1 =
    worstBand === "closed"
      ? `${route}: Pass Closed conditions detected — peak ${maxSnow.toFixed(1)} cm/hr snow, ${Math.round(maxWind)} km/h winds, min visibility ${Math.round(minVis)} m.`
      : worstBand === "hold"
        ? `${route}: Hold at checkpoint${peak ? ` between ${hourLabel(peak.startHour)} and ${hourLabel(peak.endHour)}` : ""} — snowfall reaches ${maxSnow.toFixed(1)} cm/hr and temp drops to ${minTemp.toFixed(1)}°C.`
        : worstBand === "chains"
          ? `${route}: Chains required — ${maxSnow.toFixed(1)} cm/hr snowfall and ${minTemp.toFixed(1)}°C surface icing risk.`
          : `${route}: Corridor conditions are within Go thresholds (min ${minTemp.toFixed(1)}°C, max wind ${Math.round(maxWind)} km/h).`;

  const isTwoWheeler = /two-wheeler|bike|motorcycle/i.test(vehicleType);
  const isHeavy = /truck|bus|heavy/i.test(vehicleType);
  const line2 = isTwoWheeler
    ? `Two-wheelers face extreme black-ice and wind-chill risk at ${minTemp.toFixed(1)}°C — avoid crossing if chains or hold bands appear.`
    : isHeavy
      ? `For a ${vehicleType}, verify axle chains and air-brake antifreeze before Sonamarg/Drass checkposts; steep gradients glaze rapidly below -3°C.`
      : `For a ${vehicleType}, keep snow chains accessible and maintain low-gear engine braking on descents near ${minTemp.toFixed(1)}°C.`;

  const line3 =
    goHours.length > 0
      ? `Best crossing window: ${hourLabel(goHours[0].hour)}–${hourLabel((goHours[goHours.length - 1].hour + 1) % 24)} where visibility and snowfall stay clear.`
      : chainOrBetter.length > 0
        ? `Only proceed during ${hourLabel(chainOrBetter[0].hour)}–${hourLabel((chainOrBetter[chainOrBetter.length - 1].hour + 1) % 24)} with snow chains fitted and 4WD engaged.`
        : `No safe crossing window in these hours — wait for BRO clearance and checkpoint reopening before entering the pass.`;

  const line4 = passengers
    ? `With ${passengers} passenger(s) on board, top up fuel above 75%, carry warm blankets and drinking water, and keep offline SOS ready.`
    : `Keep fuel above 75% before leaving Sonamarg or Drass, obey BRO/J&K Police gate timings, and keep the Stranded Beacon ready if halted.`;

  const timeline = hourly.map((h) => ({
    label: `${hourLabel(h.hour)}–${hourLabel((h.hour + 1) % 24)}`,
    action: BAND_META[h.band].action,
    band: h.band,
    note: `${BAND_META[h.band].label} · ${h.tempC.toFixed(1)}°C, ${h.snowfall.toFixed(1)} cm/hr snow, ${Math.round(h.windspeed)} km/h wind, ${Math.round(h.visibility)} m vis.`,
  }));

  const carryChecklist = [
    "Fitted snow chains & tow strap",
    "Fuel tank at 75%+ before checkpoint",
    "Thermal blankets & extra warm layers",
    "Drinking water, dry rations & power bank",
    "First-aid kit, torch & shovel",
  ];

  const ifStranded = [
    "Stay inside the vehicle and keep hazard lights visible during snowfall.",
    "Clear snow from around the exhaust pipe before running the heater.",
    "Run the engine intermittently (10 min per hour) to conserve fuel and heat.",
    "Send your Stranded Beacon GPS + triage flags below, or dial 112.",
  ];

  return {
    verdict: BAND_META[worstBand].label,
    band: worstBand,
    riskSummary: [line1, line2, line3, line4],
    timeline,
    carryChecklist,
    ifStranded,
  };
}

// ---------------------------------------------------------------------------
// Passability threshold engine (mirrors web/src/lib/pass.ts)
// ---------------------------------------------------------------------------

function passabilityScore(tempC, snowfall, windspeed, visibility) {
  const scores = [
    snowfall >= THRESHOLDS.snowfall.closed
      ? "closed"
      : snowfall >= THRESHOLDS.snowfall.hold
        ? "hold"
        : snowfall >= THRESHOLDS.snowfall.chains
          ? "chains"
          : "go",
    tempC <= THRESHOLDS.tempC.closed
      ? "closed"
      : tempC <= THRESHOLDS.tempC.hold
        ? "hold"
        : tempC <= THRESHOLDS.tempC.chains
          ? "chains"
          : "go",
    windspeed >= THRESHOLDS.windspeed.closed
      ? "closed"
      : windspeed >= THRESHOLDS.windspeed.hold
        ? "hold"
        : windspeed >= THRESHOLDS.windspeed.chains
          ? "chains"
          : "go",
    visibility < THRESHOLDS.visibility.hold
      ? "closed"
      : visibility < THRESHOLDS.visibility.chains
        ? "hold"
        : visibility < THRESHOLDS.visibility.go
          ? "chains"
          : "go",
  ];
  return scores.reduce(
    (worst, curr) =>
      BAND_ORDER.indexOf(curr) > BAND_ORDER.indexOf(worst) ? curr : worst,
    "go"
  );
}

function worstBandOf(hourly) {
  return hourly.reduce(
    (worst, h) =>
      BAND_ORDER.indexOf(h.band) > BAND_ORDER.indexOf(worst) ? h.band : worst,
    "go"
  );
}

function peakDangerWindow(hourly) {
  const worstBand = worstBandOf(hourly);
  if (worstBand === "go") return null;
  const danger = hourly.filter((h) => h.band === worstBand);
  if (danger.length === 0) return null;
  return {
    startHour: danger[0].hour,
    endHour: (danger[danger.length - 1].hour + 1) % 24,
    worstBand,
  };
}

function hourLabel(hour) {
  const h = ((Number(hour) % 24) + 24) % 24;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const ampm = h < 12 ? "am" : "pm";
  return `${h12}${ampm}`;
}

function asStringArray(v) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => str(x)).filter(Boolean);
}

function toFiniteNumber(v) {
  if (typeof v !== "number" && typeof v !== "string") return null;
  if (typeof v === "string" && !v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v) {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}

function resp(statusCode, bodyObj) {
  return { statusCode, headers: CORS, body: JSON.stringify(bodyObj) };
}
