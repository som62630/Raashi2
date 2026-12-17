// Raahi — emergency vehicle beacon client. Talks to the trackLocation Lambda
// when VITE_TRACK_URL is set, and also persists local session beacons so
// offline/single-device drills and rescue triage views always work cleanly.

import { nearestCorridorLandmark } from "./pass";

const TRACK_URL = import.meta.env.VITE_TRACK_URL as string | undefined;

/** Minimum gap between remote uploads — saves battery and mobile data. */
const MIN_INTERVAL_MS = 15_000;
const LOCAL_BEACONS_KEY = "raahi-local-beacons";

export const trackingEnabled = Boolean(TRACK_URL);

export type TriageFlag = "medical" | "infant" | "elderly" | "lowFuel";

export type TriageMeta = {
  vehicleType?: string;
  passengers?: number;
  flags?: TriageFlag[];
  notes?: string;
};

export type ActiveBeacon = {
  sessionId: string;
  lat: number;
  lon: number;
  accuracyMeters: number | null;
  vehicleType: string;
  passengers: number;
  flags: TriageFlag[];
  landmark: string | null;
  notes: string | null;
  priorityScore: number;
  updatedAt: string;
  ageSeconds: number;
  source: "live" | "local" | "drill";
};

export function computePriorityScore(flags: TriageFlag[], passengers: number): number {
  let score = 0;
  if (flags.includes("medical")) score += 100;
  if (flags.includes("infant")) score += 40;
  if (flags.includes("elderly")) score += 30;
  if (flags.includes("lowFuel")) score += 20;
  score += Math.min(20, Math.max(1, passengers) * 2);
  return score;
}

/** Random 128-bit session ID, base64url (22 chars). */
export function newSessionId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Link the emergency contact or rescue team opens. */
export function trackLink(sessionId: string): string | null {
  return TRACK_URL ? `${TRACK_URL}?s=${encodeURIComponent(sessionId)}` : null;
}

export type Tracker = {
  report: (lat: number, lon: number, accuracy?: number, meta?: TriageMeta) => void;
  stop: () => void;
};

function readLocalBeacons(): ActiveBeacon[] {
  try {
    const raw = localStorage.getItem(LOCAL_BEACONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ActiveBeacon[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed
      .filter((b) => now - new Date(b.updatedAt).getTime() < 6 * 60 * 60 * 1000)
      .map((b) => ({
        ...b,
        ageSeconds: Math.max(0, Math.floor((now - new Date(b.updatedAt).getTime()) / 1000)),
      }));
  } catch {
    return [];
  }
}

function upsertLocalBeacon(beacon: ActiveBeacon) {
  try {
    const all = readLocalBeacons().filter((b) => b.sessionId !== beacon.sessionId);
    all.unshift(beacon);
    localStorage.setItem(LOCAL_BEACONS_KEY, JSON.stringify(all.slice(0, 30)));
  } catch {
    /* ignore storage errors */
  }
}

function removeLocalBeacon(sessionId: string) {
  try {
    const all = readLocalBeacons().filter((b) => b.sessionId !== sessionId);
    localStorage.setItem(LOCAL_BEACONS_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

export function createTracker(sessionId: string, initialMeta?: TriageMeta): Tracker {
  let last = 0;
  let stopped = false;
  let currentMeta: TriageMeta = initialMeta ?? {};

  const post = (body: unknown, keepalive = false) => {
    if (!TRACK_URL) return Promise.resolve();
    return fetch(TRACK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive,
    }).catch(() => {
      /* best effort: local beacon + SOS link still work */
    });
  };

  return {
    report(lat, lon, accuracy, meta) {
      if (stopped) return;
      if (meta) currentMeta = { ...currentMeta, ...meta };
      const now = Date.now();
      const flags = currentMeta.flags ?? [];
      const passengers = Math.max(1, currentMeta.passengers ?? 1);
      const vehicleType = currentMeta.vehicleType || "Vehicle";
      const landmark = nearestCorridorLandmark(lat, lon);
      const priorityScore = computePriorityScore(flags, passengers);

      upsertLocalBeacon({
        sessionId,
        lat: Math.round(lat * 1e5) / 1e5,
        lon: Math.round(lon * 1e5) / 1e5,
        accuracyMeters:
          typeof accuracy === "number" && Number.isFinite(accuracy)
            ? Math.round(accuracy)
            : null,
        vehicleType,
        passengers,
        flags,
        landmark,
        notes: currentMeta.notes?.trim() || null,
        priorityScore,
        updatedAt: new Date(now).toISOString(),
        ageSeconds: 0,
        source: TRACK_URL ? "live" : "local",
      });

      if (!TRACK_URL || now - last < MIN_INTERVAL_MS) return;
      last = now;
      void post({
        sessionId,
        lat,
        lon,
        ...(typeof accuracy === "number" && Number.isFinite(accuracy)
          ? { accuracy }
          : {}),
        vehicleType,
        passengers,
        flags,
        ...(landmark ? { landmark } : {}),
        ...(currentMeta.notes?.trim() ? { notes: currentMeta.notes.trim() } : {}),
        consent: true,
      });
    },
    stop() {
      if (stopped) return;
      stopped = true;
      removeLocalBeacon(sessionId);
      void post({ sessionId, action: "stop" }, true);
    },
  };
}

/** Sample Zojila corridor drill beacons for Rescue Dashboard when no live backend is active. */
export function sampleDrillBeacons(): ActiveBeacon[] {
  const now = Date.now();
  return [
    {
      sessionId: "drill-zero-point-med",
      lat: 34.2608,
      lon: 75.4792,
      accuracyMeters: 18,
      vehicleType: "SUV / 4WD",
      passengers: 5,
      flags: ["medical", "lowFuel"],
      landmark: "0.1 km from Zojila Zero Point",
      notes: "Breathing distress reported; heater fuel under 15%.",
      priorityScore: computePriorityScore(["medical", "lowFuel"], 5),
      updatedAt: new Date(now - 4 * 60 * 1000).toISOString(),
      ageSeconds: 240,
      source: "drill",
    },
    {
      sessionId: "drill-ranga-morh-inf",
      lat: 34.2624,
      lon: 75.4488,
      accuracyMeters: 25,
      vehicleType: "Car / Sedan",
      passengers: 4,
      flags: ["infant", "elderly"],
      landmark: "0.1 km from Ranga Morh",
      notes: "Stuck behind snowdrift; 8-month-old infant & 71yo passenger.",
      priorityScore: computePriorityScore(["infant", "elderly"], 4),
      updatedAt: new Date(now - 11 * 60 * 1000).toISOString(),
      ageSeconds: 660,
      source: "drill",
    },
    {
      sessionId: "drill-gumri-truck",
      lat: 34.2869,
      lon: 75.5665,
      accuracyMeters: 30,
      vehicleType: "Heavy Truck / Bus",
      passengers: 2,
      flags: ["lowFuel"],
      landmark: "At Gumri BRO Camp",
      notes: "Chains snapped on gradient; awaiting BRO recovery.",
      priorityScore: computePriorityScore(["lowFuel"], 2),
      updatedAt: new Date(now - 19 * 60 * 1000).toISOString(),
      ageSeconds: 1140,
      source: "drill",
    },
  ];
}

export async function fetchActiveBeacons(): Promise<{
  beacons: ActiveBeacon[];
  mode: "live" | "local";
}> {
  const local = readLocalBeacons();

  if (TRACK_URL) {
    try {
      const res = await fetch(`${TRACK_URL}?list=1`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as {
          beacons?: Omit<ActiveBeacon, "source">[];
        };
        const remote: ActiveBeacon[] = (data.beacons ?? []).map((b) => ({
          ...b,
          source: "live",
        }));
        const merged = new Map<string, ActiveBeacon>();
        for (const b of local) merged.set(b.sessionId, b);
        for (const b of remote) merged.set(b.sessionId, b);
        const list = [...merged.values()].sort(
          (a, b) => b.priorityScore - a.priorityScore || a.ageSeconds - b.ageSeconds
        );
        return { beacons: list, mode: "live" };
      }
    } catch {
      /* fall back to local beacons */
    }
  }

  const list = [...local].sort(
    (a, b) => b.priorityScore - a.priorityScore || a.ageSeconds - b.ageSeconds
  );
  return { beacons: list, mode: "local" };
}
