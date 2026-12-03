const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  ensureSessionFiles,
  fetchVfxPasteSessionData,
} = require("../lib/sessionManager");

const creds = {
  me: { id: "919876543210:12@s.whatsapp.net" },
  registered: true,
  noiseKey: { private: "private-key", public: "public-key" },
};

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "vfx-session-test-"));
}

test("VFX-MD paste IDs fetch and decode the legacy Base64 creds payload", async () => {
  let requestedUrl = "";
  const data = await fetchVfxPasteSessionData("VFX-MD:paste123", async (url, options) => {
    requestedUrl = url;
    assert.equal(options.timeout, 15000);
    return { data: Buffer.from(JSON.stringify(creds)).toString("base64") };
  });

  assert.equal(requestedUrl, "https://paste.c-net.org/paste123");
  assert.deepEqual(JSON.parse(data["creds.json"]), creds);
});

test("VFX-MD session is restored into the bot auth directory", async (t) => {
  const sessionDir = tempDir();
  t.after(() => fs.rmSync(sessionDir, { recursive: true, force: true }));
  let requestedUrl = "";

  const state = await ensureSessionFiles({
    sessionId: "VFX-MD:paste123",
    sessionDir,
    httpGet: async (url) => {
      requestedUrl = url;
      return { data: Buffer.from(JSON.stringify(creds)).toString("base64") };
    },
  });

  assert.equal(state.status, "restored");
  assert.equal(state.restoredCount, 1);
  assert.equal(requestedUrl, "https://paste.c-net.org/paste123");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sessionDir, "creds.json"), "utf8")), creds);
  assert.equal(fs.readFileSync(path.join(sessionDir, ".session_id"), "utf8"), "VFX-MD:paste123");
});

test("VFX-MD rejects unsafe paste IDs without making a network request", async () => {
  let called = false;
  const result = await fetchVfxPasteSessionData("VFX-MD:https://attacker.example/x", async () => {
    called = true;
    return { data: "" };
  });
  assert.equal(result, null);
  assert.equal(called, false);
});

test("legacy Gist session IDs still restore", async (t) => {
  const sessionDir = tempDir();
  t.after(() => fs.rmSync(sessionDir, { recursive: true, force: true }));
  let requestedUrl = "";

  const state = await ensureSessionFiles({
    sessionId: "X-BOT-MD:gist-123",
    sessionDir,
    httpGet: async (url) => {
      requestedUrl = url;
      return { data: { "creds.json": JSON.stringify(creds) } };
    },
  });

  assert.equal(state.status, "restored");
  assert.equal(requestedUrl, "https://gist.github.com/ESWIN-SPERKY/gist-123/raw");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sessionDir, "creds.json"), "utf8")), creds);
});
