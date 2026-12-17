// Raahi — trackLocation Lambda (Function URL). Node 20 runtime.
//
// Opt-in, short-lived "last known location" + triage beacon for stranded vehicles.
//   POST { sessionId, lat, lon, accuracy?, consent: true,
//          vehicleType?, passengers?, flags?, landmark?, notes? } -> store/update
//   POST { sessionId, action: "stop" }                             -> delete now
//   GET  ?s=<sessionId>                                            -> 302 to map
//   GET  ?s=<sessionId>&format=json                                -> single JSON
//   GET  ?list=1                                                   -> rescue feed JSON (sorted by priority)

import {
  DynamoDBClient,
  PutItemCommand,
  GetItemCommand,
  DeleteItemCommand,
  ScanCommand,
} from "@aws-sdk/client-dynamodb";

const TABLE = process.env.TRACK_TABLE || "";
const TTL_SECONDS = Number(process.env.TRACK_TTL_SECONDS) || 6 * 60 * 60;
const SESSION_RE = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_BODY_BYTES = 4096;

const ALLOWED_FLAGS = new Set(["medical", "infant", "elderly", "lowFuel"]);

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};
const PRIVATE = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

// --- storage --------------------------------------------------------------
// DynamoDB in AWS (TRACK_TABLE set); in-memory Map for local dev and tests.

const memory = new Map();
let ddb = null;
const db = () => (ddb ??= new DynamoDBClient({}));

function itemToRecord(i) {
  const acc = i.accuracy ? Number(i.accuracy.N) : -1;
  const pax = i.passengers ? Number(i.passengers.N) : 1;
  const prio = i.priorityScore ? Number(i.priorityScore.N) : 0;
  let flags = [];
  if (i.flags?.S) {
    try {
      const parsed = JSON.parse(i.flags.S);
      if (Array.isArray(parsed)) flags = parsed.filter((f) => ALLOWED_FLAGS.has(f));
    } catch {
      flags = [];
    }
  }
  return {
    sessionId: i.sessionId.S,
    lat: Number(i.lat.N),
    lon: Number(i.lon.N),
    accuracy: acc >= 0 ? acc : null,
    vehicleType: i.vehicleType?.S || "Vehicle",
    passengers: Number.isFinite(pax) && pax >= 1 ? pax : 1,
    flags,
    landmark: i.landmark?.S || null,
    notes: i.notes?.S || null,
    priorityScore: Number.isFinite(prio) ? prio : 0,
    updatedAt: Number(i.updatedAt.N),
    expiresAt: Number(i.expiresAt.N),
  };
}

export const store = {
  async put(rec) {
    if (!TABLE) {
      memory.set(rec.sessionId, rec);
      return;
    }
    const Item = {
      sessionId: { S: rec.sessionId },
      lat: { N: String(rec.lat) },
      lon: { N: String(rec.lon) },
      accuracy: { N: String(rec.accuracy ?? -1) },
      vehicleType: { S: rec.vehicleType },
      passengers: { N: String(rec.passengers) },
      flags: { S: JSON.stringify(rec.flags) },
      priorityScore: { N: String(rec.priorityScore) },
      updatedAt: { N: String(rec.updatedAt) },
      expiresAt: { N: String(rec.expiresAt) },
    };
    if (rec.landmark) Item.landmark = { S: rec.landmark };
    if (rec.notes) Item.notes = { S: rec.notes };

    await db().send(new PutItemCommand({ TableName: TABLE, Item }));
  },
  async get(sessionId) {
    if (!TABLE) return memory.get(sessionId) ?? null;
    const out = await db().send(
      new GetItemCommand({
        TableName: TABLE,
        Key: { sessionId: { S: sessionId } },
        ConsistentRead: true,
      })
    );
    return out.Item ? itemToRecord(out.Item) : null;
  },
  async listActive(t) {
    if (!TABLE) {
      return [...memory.values()].filter((r) => r.expiresAt > t);
    }
    const out = await db().send(
      new ScanCommand({
        TableName: TABLE,
        FilterExpression: "expiresAt > :now",
        ExpressionAttributeValues: { ":now": { N: String(t) } },
      })
    );
    return (out.Items ?? []).map(itemToRecord);
  },
  async del(sessionId) {
    if (!TABLE) {
      memory.delete(sessionId);
      return;
    }
    await db().send(
      new DeleteItemCommand({
        TableName: TABLE,
        Key: { sessionId: { S: sessionId } },
      })
    );
  },
};

// --- handler --------------------------------------------------------------

export const handler = async (event, now = () => Math.floor(Date.now() / 1000)) => {
  const method =
    event?.requestContext?.http?.method ?? event?.httpMethod ?? "GET";

  if (method === "OPTIONS") return json(200, {}, true);

  try {
    if (method === "POST") return await onPost(event, now);
    if (method === "GET") return await onGet(event, now);
    return json(405, { error: "Method not allowed" });
  } catch (err) {
    console.error("trackLocation failed:", err);
    return json(500, { error: "Could not process request." });
  }
};

async function onPost(event, now) {
  const raw = event?.isBase64Encoded
    ? Buffer.from(event.body ?? "", "base64").toString("utf8")
    : event?.body ?? "";
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return json(413, { error: "Body too large." });
  }
  let input;
  try {
    input = raw ? JSON.parse(raw) : {};
  } catch {
    return json(400, { error: "Invalid JSON body" });
  }
  if (!input || typeof input !== "object") {
    return json(400, { error: "Invalid JSON body" });
  }

  const sessionId = input.sessionId;
  if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId)) {
    return json(400, { error: "Invalid sessionId." });
  }

  if (input.action === "stop") {
    await store.del(sessionId);
    return json(200, { ok: true, stopped: true });
  }

  if (input.consent !== true) {
    return json(400, { error: "Location sharing requires consent." });
  }
  const lat = num(input.lat);
  const lon = num(input.lon);
  if (lat == null || lon == null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return json(400, { error: "Invalid coordinates." });
  }
  const accRaw = num(input.accuracy);
  const accuracy =
    accRaw != null && accRaw >= 0 && accRaw <= 100000 ? Math.round(accRaw) : null;

  const paxRaw = num(input.passengers);
  const passengers =
    paxRaw != null && Number.isInteger(paxRaw) && paxRaw >= 1 && paxRaw <= 80
      ? paxRaw
      : 1;

  const flags = Array.isArray(input.flags)
    ? [...new Set(input.flags.filter((f) => ALLOWED_FLAGS.has(f)))]
    : [];

  const vehicleType = str(input.vehicleType, 40) || "Vehicle";
  const landmark = str(input.landmark, 80) || null;
  const notes = str(input.notes, 200) || null;
  const priorityScore = computePriority(flags, passengers);

  const t = now();
  await store.put({
    sessionId,
    lat: round5(lat),
    lon: round5(lon),
    accuracy,
    vehicleType,
    passengers,
    flags,
    landmark,
    notes,
    priorityScore,
    updatedAt: t,
    expiresAt: t + TTL_SECONDS,
  });
  return json(200, { ok: true, priorityScore, expiresInSeconds: TTL_SECONDS });
}

async function onGet(event, now) {
  const qs = event?.queryStringParameters ?? {};
  const t = now();

  if (qs.list === "1" || qs.mode === "rescue") {
    const active = await store.listActive(t);
    active.sort((a, b) => b.priorityScore - a.priorityScore || b.updatedAt - a.updatedAt);
    return json(200, {
      beacons: active.map((r) => ({
        sessionId: r.sessionId,
        lat: r.lat,
        lon: r.lon,
        accuracyMeters: r.accuracy,
        vehicleType: r.vehicleType,
        passengers: r.passengers,
        flags: r.flags,
        landmark: r.landmark,
        notes: r.notes,
        priorityScore: r.priorityScore,
        updatedAt: new Date(r.updatedAt * 1000).toISOString(),
        ageSeconds: Math.max(0, t - r.updatedAt),
      })),
    });
  }

  const sessionId = qs.s;
  if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId)) {
    return json(400, { error: "Invalid link." });
  }
  const rec = await store.get(sessionId);
  if (!rec || rec.expiresAt <= t) {
    if (rec) await store.del(sessionId).catch(() => {});
    return json(404, { error: "No recent location for this link." });
  }

  const ageSeconds = Math.max(0, t - rec.updatedAt);
  if (qs.format === "json") {
    return json(200, {
      lat: rec.lat,
      lon: rec.lon,
      accuracyMeters: rec.accuracy,
      vehicleType: rec.vehicleType,
      passengers: rec.passengers,
      flags: rec.flags,
      landmark: rec.landmark,
      notes: rec.notes,
      priorityScore: rec.priorityScore,
      updatedAt: new Date(rec.updatedAt * 1000).toISOString(),
      ageSeconds,
    });
  }
  return {
    statusCode: 302,
    headers: {
      ...CORS,
      ...PRIVATE,
      Location: `https://maps.google.com/?q=${rec.lat},${rec.lon}`,
    },
    body: "",
  };
}

// --- helpers --------------------------------------------------------------

/**
 * Triage priority:
 *   medical  +100
 *   infant   +40
 *   elderly  +30
 *   lowFuel  +20
 *   each extra passenger +2 (capped)
 */
function computePriority(flags, passengers) {
  let score = 0;
  if (flags.includes("medical")) score += 100;
  if (flags.includes("infant")) score += 40;
  if (flags.includes("elderly")) score += 30;
  if (flags.includes("lowFuel")) score += 20;
  score += Math.min(20, passengers * 2);
  return score;
}

function num(v) {
  if (typeof v === "string" && v.trim() === "") return null;
  if (typeof v !== "number" && typeof v !== "string") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v, maxLen) {
  if (typeof v !== "string") return "";
  return v.trim().slice(0, maxLen);
}

function round5(n) {
  return Math.round(n * 1e5) / 1e5;
}

function json(statusCode, bodyObj, preflight = false) {
  return {
    statusCode,
    headers: {
      ...CORS,
      ...(preflight ? {} : PRIVATE),
      "Content-Type": "application/json",
    },
    body: preflight ? "" : JSON.stringify(bodyObj),
  };
}
