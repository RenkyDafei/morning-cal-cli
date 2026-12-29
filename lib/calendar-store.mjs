import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, "..");

const VALID_CATEGORIES = new Set(["work", "personal", "meeting", "important"]);
const VALID_REPEATS = new Set(["none", "daily", "weekly", "weekdays", "monthly"]);

function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function getUserConfigPath() {
  return path.join(os.homedir(), ".morning-calendar", "config.json");
}

export function getConfig() {
  const firebaseConfig = readJsonSafe(
    path.join(pkgRoot, "firebase-applet-config.json"),
    {}
  );
  const userConfigPath = getUserConfigPath();
  const userConfig = readJsonSafe(userConfigPath, {});

  const apiKey = process.env.FIREBASE_API_KEY || userConfig.apiKey || firebaseConfig.apiKey || "";
  const projectId =
    process.env.FIREBASE_PROJECT_ID || userConfig.projectId || firebaseConfig.projectId || "";
  const databaseId =
    process.env.FIRESTORE_DATABASE_ID ||
    userConfig.databaseId ||
    firebaseConfig.firestoreDatabaseId ||
    "(default)";
  const idToken = process.env.FIREBASE_ID_TOKEN || userConfig.idToken || "";
  const refreshToken = process.env.FIREBASE_REFRESH_TOKEN || userConfig.refreshToken || "";
  const email = userConfig.email || decodeJwtEmail(idToken) || "";
  const ownerId =
    process.env.CALENDAR_OWNER_ID ||
    userConfig.ownerId ||
    decodeJwtSub(idToken) ||
    "local-user";
  const storePath =
    process.env.CALENDAR_STORE_PATH ||
    userConfig.storePath ||
    path.join(os.homedir(), ".morning-calendar", "events.json");

  return {
    mode: idToken || refreshToken ? "firestore" : "local",
    apiKey,
    projectId,
    databaseId,
    idToken,
    refreshToken,
    email,
    ownerId,
    expiresAt: userConfig.expiresAt || 0,
    storePath,
    userConfigPath,
  };
}

function decodeJwtPayload(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function decodeJwtSub(token) {
  const payload = decodeJwtPayload(token);
  return payload?.user_id || payload?.sub || "";
}

function decodeJwtEmail(token) {
  const payload = decodeJwtPayload(token);
  return payload?.email || "";
}

export function saveUserConfig(patch) {
  const userConfigPath = getUserConfigPath();
  fs.mkdirSync(path.dirname(userConfigPath), { recursive: true });
  const current = readJsonSafe(userConfigPath, {});
  const next = { ...current, ...patch };
  fs.writeFileSync(userConfigPath, JSON.stringify(next, null, 2) + "\n", "utf8");
  return userConfigPath;
}

export function clearAuthConfig() {
  return saveUserConfig({
    idToken: "",
    refreshToken: "",
    ownerId: "",
    email: "",
    expiresAt: 0,
  });
}

async function ensureFreshToken(cfg) {
  if (process.env.FIREBASE_ID_TOKEN) return cfg.idToken;
  const nowSec = Math.floor(Date.now() / 1000);
  if (cfg.idToken && (!cfg.expiresAt || cfg.expiresAt > nowSec + 60)) {
    return cfg.idToken;
  }
  if (!cfg.refreshToken || !cfg.apiKey) {
    return cfg.idToken;
  }
  const res = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cfg.apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: cfg.refreshToken,
      }),
    }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`刷新登录令牌失败 (${res.status})，请重新执行 morning-cal auth login: ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  const nextIdToken = data.id_token;
  const nextRefreshToken = data.refresh_token || cfg.refreshToken;
  const expiresAt = nowSec + Number(data.expires_in || 3600);
  const ownerId = data.user_id || decodeJwtSub(nextIdToken) || cfg.ownerId;
  saveUserConfig({
    idToken: nextIdToken,
    refreshToken: nextRefreshToken,
    expiresAt,
    ownerId,
  });
  return nextIdToken;
}

export function todayLocalDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function assertDate(val, field) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
    throw new Error(`${field} 必须是 YYYY-MM-DD 格式，当前值: ${val}`);
  }
}

function assertTime(val, field) {
  if (!/^\d{2}:\d{2}$/.test(val)) {
    throw new Error(`${field} 必须是 HH:MM 格式，当前值: ${val}`);
  }
}

export function normalizeEventInput(input, { ownerId, existing } = {}) {
  const title = (input.title ?? existing?.title ?? "").trim();
  if (!title || title.length > 80) {
    throw new Error("title 不能为空且长度不超过 80 个字符");
  }

  const startDate = input.startDate ?? existing?.startDate ?? todayLocalDate();
  assertDate(startDate, "startDate");

  const endDate = input.endDate ?? existing?.endDate ?? startDate;
  assertDate(endDate, "endDate");
  if (endDate < startDate) {
    throw new Error("endDate 不能早于 startDate");
  }

  const allDay = Boolean(input.allDay ?? existing?.allDay ?? false);
  const startTime = input.startTime ?? existing?.startTime ?? (allDay ? "00:00" : "09:00");
  const endTime = input.endTime ?? existing?.endTime ?? (allDay ? "23:59" : "10:00");
  assertTime(startTime, "startTime");
  assertTime(endTime, "endTime");

  const category = input.category ?? existing?.category ?? "work";
  if (!VALID_CATEGORIES.has(category)) {
    throw new Error(`category 必须是 work / personal / meeting / important，当前值: ${category}`);
  }

  const repeat = input.repeat ?? existing?.repeat ?? "none";
  if (!VALID_REPEATS.has(repeat)) {
    throw new Error(`repeat 必须是 none / daily / weekly / weekdays / monthly，当前值: ${repeat}`);
  }

  const reminderRaw = input.reminder ?? existing?.reminder ?? 15;
  const reminder = Number(reminderRaw);
  if (!Number.isFinite(reminder) || reminder < -1 || reminder > 10080) {
    throw new Error("reminder 必须在 -1 到 10080 之间（分钟）");
  }

  const location = String(input.location ?? existing?.location ?? "").slice(0, 120);
  const notes = String(input.notes ?? existing?.notes ?? "").slice(0, 5000);
  const completed = Boolean(input.completed ?? existing?.completed ?? false);
  const nowIso = new Date().toISOString();

  return {
    ownerId: existing?.ownerId || ownerId || "local-user",
    title,
    startDate,
    endDate,
    startTime,
    endTime,
    allDay,
    category,
    reminder,
    repeat,
    location,
    notes,
    completed,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
}

// --- Local JSON store ---
function loadLocalEvents(storePath) {
  return readJsonSafe(storePath, []);
}

function saveLocalEvents(storePath, events) {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify(events, null, 2) + "\n", "utf8");
}

function filterEvents(events, filters = {}) {
  const { startDate, endDate, category, search, includeCompleted = true } = filters;
  const q = search ? String(search).trim().toLowerCase() : "";
  return events
    .filter((ev) => {
      if (!includeCompleted && ev.completed) return false;
      if (category && ev.category !== category) return false;
      if (startDate && ev.endDate < startDate) return false;
      if (endDate && ev.startDate > endDate) return false;
      if (q) {
        const hay = `${ev.title} ${ev.location} ${ev.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
      return a.startTime.localeCompare(b.startTime);
    });
}

// --- Firestore REST helpers ---
function toFirestoreValue(val) {
  if (typeof val === "boolean") return { booleanValue: val };
  if (typeof val === "number") return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === "string") return { stringValue: val };
  return { nullValue: null };
}

function fromFirestoreValue(val) {
  if (!val || typeof val !== "object") return undefined;
  if ("stringValue" in val) return val.stringValue;
  if ("booleanValue" in val) return val.booleanValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("timestampValue" in val) return val.timestampValue;
  if ("nullValue" in val) return null;
  return undefined;
}

function fromFirestoreDoc(doc) {
  const parts = doc.name.split("/");
  const id = parts[parts.length - 1];
  const fields = doc.fields || {};
  const obj = { id };
  for (const [k, v] of Object.entries(fields)) {
    obj[k] = fromFirestoreValue(v);
  }
  return obj;
}

function toFirestoreFields(ev) {
  const fields = {};
  for (const [k, v] of Object.entries(ev)) {
    if (k === "id") continue;
    if (k === "createdAt" || k === "updatedAt") {
      fields[k] = { timestampValue: v };
    } else {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

function firestoreBaseUrl(cfg) {
  return `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${cfg.databaseId}/documents`;
}

async function firestoreRequest(cfg, url, options = {}) {
  const token = await ensureFreshToken(cfg);
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Firestore 请求失败 (${res.status}): ${text.slice(0, 300)}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// --- Public API ---
export async function listEvents(filters = {}) {
  const cfg = getConfig();
  if (cfg.mode === "local") {
    return filterEvents(loadLocalEvents(cfg.storePath), filters);
  }
  const url = `${firestoreBaseUrl(cfg)}:runQuery`;
  const body = {
    structuredQuery: {
      from: [{ collectionId: "events" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "ownerId" },
          op: "EQUAL",
          value: { stringValue: cfg.ownerId },
        },
      },
      limit: 500,
    },
  };
  const rows = await firestoreRequest(cfg, url, { method: "POST", body: JSON.stringify(body) });
  const events = (rows || []).filter((r) => r.document).map((r) => fromFirestoreDoc(r.document));
  return filterEvents(events, filters);
}

export async function getEvent(id) {
  if (!id) throw new Error("缺少日程 ID");
  const cfg = getConfig();
  if (cfg.mode === "local") {
    const ev = loadLocalEvents(cfg.storePath).find((e) => e.id === id);
    if (!ev) throw new Error(`未找到日程: ${id}`);
    return ev;
  }
  const url = `${firestoreBaseUrl(cfg)}/events/${encodeURIComponent(id)}`;
  const doc = await firestoreRequest(cfg, url, { method: "GET" });
  return fromFirestoreDoc(doc);
}

export async function createEvent(input) {
  const cfg = getConfig();
  const data = normalizeEventInput(input, { ownerId: cfg.ownerId });
  if (cfg.mode === "local") {
    const events = loadLocalEvents(cfg.storePath);
    const id = input.id || `evt_${crypto.randomBytes(6).toString("hex")}`;
    const record = { id, ...data };
    events.push(record);
    saveLocalEvents(cfg.storePath, events);
    return record;
  }
  const url = `${firestoreBaseUrl(cfg)}/events`;
  const doc = await firestoreRequest(cfg, url, {
    method: "POST",
    body: JSON.stringify({ fields: toFirestoreFields(data) }),
  });
  return fromFirestoreDoc(doc);
}

export async function updateEvent(id, patch) {
  if (!id) throw new Error("缺少日程 ID");
  const cfg = getConfig();
  const existing = await getEvent(id);
  const next = normalizeEventInput(patch, { ownerId: cfg.ownerId, existing });
  if (cfg.mode === "local") {
    const events = loadLocalEvents(cfg.storePath);
    const idx = events.findIndex((e) => e.id === id);
    if (idx === -1) throw new Error(`未找到日程: ${id}`);
    const record = { id, ...next };
    events[idx] = record;
    saveLocalEvents(cfg.storePath, events);
    return record;
  }
  const url = `${firestoreBaseUrl(cfg)}/events/${encodeURIComponent(id)}`;
  const doc = await firestoreRequest(cfg, url, {
    method: "PATCH",
    body: JSON.stringify({ fields: toFirestoreFields(next) }),
  });
  return fromFirestoreDoc(doc);
}

export async function completeEvent(id, completed = true) {
  return updateEvent(id, { completed: Boolean(completed) });
}

export async function deleteEvent(id) {
  if (!id) throw new Error("缺少日程 ID");
  const cfg = getConfig();
  if (cfg.mode === "local") {
    const events = loadLocalEvents(cfg.storePath);
    const next = events.filter((e) => e.id !== id);
    if (next.length === events.length) throw new Error(`未找到日程: ${id}`);
    saveLocalEvents(cfg.storePath, next);
    return { deleted: true, id };
  }
  const url = `${firestoreBaseUrl(cfg)}/events/${encodeURIComponent(id)}`;
  await firestoreRequest(cfg, url, { method: "DELETE" });
  return { deleted: true, id };
}
