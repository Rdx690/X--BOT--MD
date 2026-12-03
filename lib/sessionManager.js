const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_SESSION_DIR = "./lib/session";
const ID_MARKER = ".session_id";
const HASH_MARKER = ".session_hash";
const INVALID_HASH_MARKER = ".invalid_hash";
const VFX_SESSION_PREFIX = "VFX-MD:";
const VFX_PASTE_ORIGIN = "https://paste.c-net.org";

function defaultHttpGet(url, options) {
  return require("axios").get(url, options);
}

function sha256(input) {
  return crypto.createHash("sha256").update(String(input || "")).digest("hex");
}

function readMarker(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8").trim();
  } catch {
    return "";
  }
}

function writeMarker(filePath, value) {
  try {
    fs.writeFileSync(filePath, String(value || "").trim(), "utf8");
  } catch {}
}

function hasValidCreds(sessionDir = DEFAULT_SESSION_DIR) {
  const credsPath = path.join(sessionDir, "creds.json");
  if (!fs.existsSync(credsPath)) return false;
  try {
    const creds = JSON.parse(fs.readFileSync(credsPath, "utf8"));
    return Boolean(creds && typeof creds === "object" && creds.me && creds.me.id);
  } catch {
    return false;
  }
}

function clearSessionJsonFiles(sessionDir = DEFAULT_SESSION_DIR, { keepInvalidHash = false } = {}) {
  if (!fs.existsSync(sessionDir)) return;
  for (const entry of fs.readdirSync(sessionDir)) {
    if (keepInvalidHash && entry === INVALID_HASH_MARKER) continue;
    try {
      fs.rmSync(path.join(sessionDir, entry), { recursive: true, force: true });
    } catch {}
  }
}

function markSessionInvalid(sessionDir = DEFAULT_SESSION_DIR) {
  const currentHash = readMarker(path.join(sessionDir, HASH_MARKER));
  clearSessionJsonFiles(sessionDir, { keepInvalidHash: true });
  if (currentHash) {
    writeMarker(path.join(sessionDir, INVALID_HASH_MARKER), currentHash);
  }
}

function readEnvSessionId(envPath = "./config.env") {
  try {
    if (!fs.existsSync(envPath)) return "";
    const content = fs.readFileSync(envPath, "utf8");
    const match = content.match(/^\s*SESSION_ID\s*=\s*(.+)$/m);
    if (!match) return "";
    return match[1].trim().replace(/^['"]|['"]$/g, "");
  } catch {
    return "";
  }
}

function toSessionFileMap(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (Object.prototype.hasOwnProperty.call(data, "creds.json")) return data;
  if (data.me && data.me.id) return { "creds.json": JSON.stringify(data) };
  return null;
}

async function fetchGistSessionData(sessionId, httpGet = defaultHttpGet) {
  const parts = String(sessionId || "").trim().split(":");
  const gistId = parts[1] || parts[0];
  const res = await httpGet(`https://gist.github.com/ESWIN-SPERKY/${encodeURIComponent(gistId)}/raw`, {
    timeout: 15000,
  });
  let data = res?.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {}
  }
  return toSessionFileMap(data);
}

function parseVfxPasteData(data) {
  if (Buffer.isBuffer(data)) data = data.toString("utf8");
  if (data && typeof data === "object") return toSessionFileMap(data);
  if (typeof data !== "string") return null;

  const raw = data.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const fileMap = toSessionFileMap(parsed);
    if (fileMap) return fileMap;
  } catch {}

  // The legacy pairing flow returns the pasted creds.json body as Base64.
  const base64 = raw.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) return null;
  try {
    const decoded = Buffer.from(base64, "base64").toString("utf8");
    const parsed = JSON.parse(decoded);
    return toSessionFileMap(parsed);
  } catch {
    return null;
  }
}

async function fetchVfxPasteSessionData(sessionId, httpGet = defaultHttpGet) {
  const value = String(sessionId || "").trim();
  if (!value.toUpperCase().startsWith(VFX_SESSION_PREFIX)) return null;
  const pasteId = value.slice(VFX_SESSION_PREFIX.length).trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(pasteId)) return null;
  const res = await httpGet(`${VFX_PASTE_ORIGIN}/${encodeURIComponent(pasteId)}`, {
    timeout: 15000,
    responseType: "text",
  });
  return parseVfxPasteData(res?.data);
}

/**
 * Ensures ./lib/session contains an active WhatsApp auth state without
 * overwriting live rotated session keys during reconnects or restarts.
 * SESSION_ID supports the legacy GitHub Gist form and VFX-MD:<pasteId>.
 */
async function ensureSessionFiles({
  sessionId,
  sessionDir = DEFAULT_SESSION_DIR,
  httpGet = defaultHttpGet,
} = {}) {
  fs.mkdirSync(sessionDir, { recursive: true });

  const cleanSessionId = String(sessionId || "").trim();
  const idMarkerPath = path.join(sessionDir, ID_MARKER);
  const hashMarkerPath = path.join(sessionDir, HASH_MARKER);
  const invalidHashPath = path.join(sessionDir, INVALID_HASH_MARKER);

  const credsValid = hasValidCreds(sessionDir);
  const storedSessionId = readMarker(idMarkerPath);

  // Never overwrite live rotated Signal/Noise keys on reconnect or restart
  // when a valid local session already exists for the same SESSION_ID.
  if (credsValid && (!cleanSessionId || !storedSessionId || storedSessionId === cleanSessionId)) {
    if (cleanSessionId && !storedSessionId) {
      writeMarker(idMarkerPath, cleanSessionId);
    }
    return { status: "existing", restoredCount: 0, blockedInvalid: false };
  }

  if (!cleanSessionId) {
    return {
      status: credsValid ? "existing" : "missing",
      restoredCount: 0,
      blockedInvalid: false,
    };
  }

  let data;
  try {
    data = cleanSessionId.toUpperCase().startsWith(VFX_SESSION_PREFIX)
      ? await fetchVfxPasteSessionData(cleanSessionId, httpGet)
      : await fetchGistSessionData(cleanSessionId, httpGet);
  } catch {
    // Do not print the session ID or request URL: either is a credential.
    console.error("Session restoration request failed; check the network and session provider.");
    return {
      status: credsValid ? "existing" : "fetch_error",
      restoredCount: 0,
      blockedInvalid: false,
    };
  }

  if (!data) {
    console.error("Session restoration returned invalid data. Check SESSION_ID and the provider format.");
    return {
      status: credsValid ? "existing" : "invalid_format",
      restoredCount: 0,
      blockedInvalid: false,
    };
  }

  const credsContent = data["creds.json"];
  let parsedCreds;
  try {
    parsedCreds = typeof credsContent === "string" ? JSON.parse(credsContent) : credsContent;
  } catch {}
  if (!parsedCreds || !parsedCreds.me || !parsedCreds.me.id) {
    console.error("Session payload is missing valid creds.json data.");
    return {
      status: credsValid ? "existing" : "invalid_format",
      restoredCount: 0,
      blockedInvalid: false,
    };
  }

  const sessionHash = sha256(JSON.stringify(data));
  const invalidHash = readMarker(invalidHashPath);

  if (!credsValid && invalidHash && invalidHash === sessionHash) {
    return {
      status: "revoked_session",
      restoredCount: 0,
      blockedInvalid: true,
    };
  }

  // Wipe stale auth files before installing a fresh or changed SESSION_ID.
  clearSessionJsonFiles(sessionDir);

  let count = 0;
  for (const key of Object.keys(data)) {
    const safeKey = path.basename(key);
    if (!safeKey || safeKey === "." || safeKey === "..") continue;
    const val = typeof data[key] === "string" ? data[key] : JSON.stringify(data[key]);
    fs.writeFileSync(path.join(sessionDir, safeKey), val, "utf8");
    count++;
  }

  writeMarker(idMarkerPath, cleanSessionId);
  writeMarker(hashMarkerPath, sessionHash);
  console.log(`Session files restored (${count} files)`);

  return { status: "restored", restoredCount: count, blockedInvalid: false };
}

module.exports = {
  DEFAULT_SESSION_DIR,
  hasValidCreds,
  clearSessionJsonFiles,
  markSessionInvalid,
  readEnvSessionId,
  fetchGistSessionData,
  fetchVfxPasteSessionData,
  ensureSessionFiles,
};
