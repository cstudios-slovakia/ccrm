<?php
/**
 * Generates a self-contained offline HTML decryptor for Koperniq encrypted backups
 * (KPRNQSEAL1 public-key sealed and KPRNQENC1\0 passphrase encrypted).
 * No external network access, no external libraries — pure WebCrypto + DecompressionStream.
 */

if (!function_exists('ccrm_backup_render_decryptor_html')) {
    function ccrm_backup_render_decryptor_html(): string
    {
        return <<<'HTML'
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; img-src data:;">
<title>Koperniq Offline Backup Decryptor</title>
<style>
  :root {
    --bg: #f5f7fa;
    --card: #ffffff;
    --text: #111827;
    --muted: #6b7280;
    --border: #d1d5db;
    --accent: #0f766e;
    --accent-hover: #0d665f;
    --error: #b91c1c;
    --ok: #047857;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f172a;
      --card: #1e293b;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --border: #334155;
      --accent: #14b8a6;
      --accent-hover: #0d9488;
      --error: #f87171;
      --ok: #34d399;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 2rem 1rem;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    line-height: 1.5;
  }
  .card {
    max-width: 680px;
    margin: 0 auto;
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 1.75rem;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.06);
  }
  h1 { margin: 0 0 0.25rem; font-size: 1.35rem; }
  .sub { margin: 0 0 1.25rem; color: var(--muted); font-size: 0.9rem; }
  .drop {
    border: 2px dashed var(--border);
    border-radius: 10px;
    padding: 1.5rem;
    text-align: center;
    cursor: pointer;
    transition: border-color 0.15s;
  }
  .drop.active { border-color: var(--accent); }
  .drop strong { display: block; margin-bottom: 0.25rem; }
  .drop small { color: var(--muted); }
  input[type="file"] { display: none; }
  .field { margin-top: 1rem; }
  label { display: block; font-weight: 600; font-size: 0.9rem; margin-bottom: 0.35rem; }
  textarea, input[type="password"] {
    width: 100%;
    padding: 0.65rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: transparent;
    color: var(--text);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.85rem;
  }
  textarea { min-height: 120px; resize: vertical; }
  .row { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; margin-top: 0.5rem; }
  .badge {
    display: inline-block;
    font-size: 0.78rem;
    padding: 0.2rem 0.55rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--muted);
    margin-top: 0.75rem;
  }
  .btn {
    background: var(--accent);
    color: #fff;
    border: 0;
    border-radius: 8px;
    padding: 0.65rem 1.25rem;
    font-size: 0.95rem;
    font-weight: 600;
    cursor: pointer;
  }
  .btn:hover:not(:disabled) { background: var(--accent-hover); }
  .btn:disabled { opacity: 0.5; cursor: not-allowed; }
  .btn-link {
    background: transparent;
    border: 1px solid var(--border);
    color: var(--text);
    border-radius: 6px;
    padding: 0.35rem 0.7rem;
    font-size: 0.82rem;
    cursor: pointer;
  }
  .check { display: flex; align-items: center; gap: 0.5rem; font-weight: 400; font-size: 0.9rem; margin-top: 1rem; }
  progress { width: 100%; height: 10px; margin-top: 1rem; }
  .status { margin-top: 0.75rem; font-size: 0.9rem; white-space: pre-wrap; word-break: break-word; }
  .status.err { color: var(--error); }
  .status.ok { color: var(--ok); }
  .hidden { display: none; }
</style>
</head>
<body>
<div class="card">
  <h1>Koperniq Offline Backup Decryptor</h1>
  <p class="sub">Everything runs locally in your browser using WebCrypto. No data leaves this device.</p>

  <div id="dropZone" class="drop" tabindex="0">
    <strong id="fileLabel">Drop an encrypted backup (.seal or .enc) here, or click to select</strong>
    <small>Supports KPRNQSEAL1 (P-256 public-key) and KPRNQENC1 (PBKDF2 passphrase)</small>
    <input id="backupInput" type="file" accept=".seal,.enc,.gz,application/octet-stream">
  </div>
  <div id="modeBadge" class="badge hidden"></div>

  <div id="sealSection" class="field hidden">
    <label for="pemInput">PKCS#8 Private Key (PEM)</label>
    <textarea id="pemInput" placeholder="-----BEGIN PRIVATE KEY-----&#10;...&#10;-----END PRIVATE KEY-----"></textarea>
    <div class="row">
      <button type="button" id="pemFileBtn" class="btn-link">Load .pem file</button>
      <input id="pemFileInput" type="file" accept=".pem,.key,.txt">
    </div>
  </div>

  <div id="encSection" class="field hidden">
    <label for="passInput">Passphrase</label>
    <input id="passInput" type="password" autocomplete="off" placeholder="Enter backup passphrase">
  </div>

  <label class="check">
    <input id="gunzipCheck" type="checkbox" checked>
    <span>Auto-decompress gzip (.gz) after decryption</span>
  </label>

  <div class="row" style="margin-top: 1.25rem;">
    <button id="decryptBtn" class="btn" disabled>Decrypt &amp; Download</button>
  </div>
  <progress id="progressBar" value="0" max="100" class="hidden"></progress>
  <div id="status" class="status"></div>
</div>

<script>
/* BEGIN_KPRNQ_CRYPTO */
const SEAL_MAGIC = new TextEncoder().encode("KPRNQSEAL1");
const ENC_MAGIC = new Uint8Array([0x4b, 0x50, 0x52, 0x4e, 0x51, 0x45, 0x4e, 0x43, 0x31, 0x00]); // "KPRNQENC1\0"
const HKDF_INFO = new TextEncoder().encode("koperniq-backup-seal-v1");
const MAX_CHUNK_SIZE = 16777216;

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function detectBackupMode(bytes) {
  if (bytes.byteLength < 10) return null;
  const head = bytes.subarray(0, 10);
  if (bytesEqual(head, SEAL_MAGIC)) return "public_key";
  if (bytesEqual(head, ENC_MAGIC)) return "passphrase";
  return null;
}

function pemToArrayBuffer(pem) {
  const clean = String(pem || "")
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  if (!clean) throw new Error("Private key PEM is empty.");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function buildAad(magic, chunkIndex, isFinal) {
  const aad = new Uint8Array(15);
  aad.set(magic, 0);
  const dv = new DataView(aad.buffer, aad.byteOffset, aad.byteLength);
  dv.setUint32(10, chunkIndex, false);
  dv.setUint8(14, isFinal);
  return aad;
}

function parseSealHeader(bytes) {
  if (bytes.byteLength < 16) throw new Error("Truncated KPRNQSEAL1 header.");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunkSize = dv.getUint32(10, false);
  const ephSpkiLen = dv.getUint16(14, false);
  if (chunkSize < 1 || chunkSize > MAX_CHUNK_SIZE) {
    throw new Error("Invalid chunkSize in header: " + chunkSize);
  }
  if (ephSpkiLen < 1 || ephSpkiLen > 1024) {
    throw new Error("Invalid ephemeral SPKI length: " + ephSpkiLen);
  }
  const offset = 16 + ephSpkiLen + 16;
  if (bytes.byteLength < offset) throw new Error("Truncated KPRNQSEAL1 key/salt header.");
  const ephSpkiDer = bytes.slice(16, 16 + ephSpkiLen);
  const hkdfSalt = bytes.slice(16 + ephSpkiLen, offset);
  return { magic: SEAL_MAGIC, chunkSize, ephSpkiDer, hkdfSalt, offset };
}

function parseEncHeader(bytes) {
  if (bytes.byteLength < 34) throw new Error("Truncated KPRNQENC1 header.");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunkSize = dv.getUint32(10, false);
  const iterations = dv.getUint32(14, false);
  if (chunkSize < 1 || chunkSize > MAX_CHUNK_SIZE) {
    throw new Error("Invalid chunkSize in header: " + chunkSize);
  }
  if (iterations < 1 || iterations > 10000000) {
    throw new Error("Invalid PBKDF2 iteration count: " + iterations);
  }
  const salt = bytes.slice(18, 34);
  return { magic: ENC_MAGIC, chunkSize, iterations, salt, offset: 34 };
}

async function deriveSealKey(privateKeyPem, ephSpkiDer, hkdfSalt) {
  const subtle = globalThis.crypto.subtle;
  const privKey = await subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(privateKeyPem),
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveBits"]
  );
  const ephPub = await subtle.importKey(
    "spki",
    ephSpkiDer,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const sharedBits = await subtle.deriveBits({ name: "ECDH", public: ephPub }, privKey, 256);
  const ikm = await subtle.importKey("raw", sharedBits, "HKDF", false, ["deriveKey"]);
  return subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: hkdfSalt, info: HKDF_INFO },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
}

async function derivePassphraseKey(passphrase, salt, iterations) {
  const subtle = globalThis.crypto.subtle;
  const baseKey = await subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );
}

async function decryptBackupBytes(fileBytes, opts = {}) {
  const bytes = fileBytes instanceof Uint8Array ? fileBytes : new Uint8Array(fileBytes);
  const mode = detectBackupMode(bytes);
  if (!mode) {
    throw new Error("Unrecognized encrypted backup header (expected KPRNQSEAL1 or KPRNQENC1).");
  }

  let header;
  let aesKey;
  if (mode === "public_key") {
    if (!opts.privateKeyPem || !String(opts.privateKeyPem).trim()) {
      throw new Error("Missing private key PEM for KPRNQSEAL1 decryption.");
    }
    header = parseSealHeader(bytes);
    aesKey = await deriveSealKey(opts.privateKeyPem, header.ephSpkiDer, header.hkdfSalt);
  } else {
    if (!opts.passphrase) {
      throw new Error("Missing passphrase for KPRNQENC1 decryption.");
    }
    header = parseEncHeader(bytes);
    aesKey = await derivePassphraseKey(String(opts.passphrase), header.salt, header.iterations);
  }

  const subtle = globalThis.crypto.subtle;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = header.offset;
  let chunkIndex = 0;
  let sawFinal = false;
  const outChunks = [];

  while (pos < bytes.byteLength) {
    if (pos + 17 > bytes.byteLength) {
      throw new Error("Truncated chunk header at chunk " + chunkIndex + ".");
    }
    const iv = bytes.subarray(pos, pos + 12);
    const isFinal = dv.getUint8(pos + 12);
    const ptLen = dv.getUint32(pos + 13, false);
    pos += 17;

    if (isFinal !== 0 && isFinal !== 1) {
      throw new Error("Invalid isFinal flag on chunk " + chunkIndex + ".");
    }
    if (ptLen > header.chunkSize) {
      throw new Error("Chunk " + chunkIndex + " exceeds declared chunkSize.");
    }
    if (pos + ptLen + 16 > bytes.byteLength) {
      throw new Error("Truncated chunk payload/tag at chunk " + chunkIndex + ".");
    }
    const ctAndTag = bytes.subarray(pos, pos + ptLen + 16);
    pos += ptLen + 16;

    const aad = buildAad(header.magic, chunkIndex, isFinal);
    let plainBuf;
    try {
      plainBuf = await subtle.decrypt(
        { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
        aesKey,
        ctAndTag
      );
    } catch (e) {
      throw new Error("Authentication failed on chunk " + chunkIndex + " (wrong key/passphrase or corrupted file).");
    }
    outChunks.push(new Uint8Array(plainBuf));
    chunkIndex++;

    if (typeof opts.onProgress === "function") {
      opts.onProgress(Math.min(100, Math.round((pos / bytes.byteLength) * 100)));
    }
    if (isFinal === 1) {
      sawFinal = true;
      break;
    }
  }

  if (!sawFinal) {
    throw new Error("Encrypted backup is truncated (missing final chunk marker).");
  }
  if (pos !== bytes.byteLength) {
    throw new Error("Encrypted backup contains unexpected trailing data after final chunk.");
  }

  return { mode, bytes: concatBytes(outChunks) };
}
/* END_KPRNQ_CRYPTO */

(function initUi() {
  const dropZone = document.getElementById("dropZone");
  const backupInput = document.getElementById("backupInput");
  const fileLabel = document.getElementById("fileLabel");
  const modeBadge = document.getElementById("modeBadge");
  const sealSection = document.getElementById("sealSection");
  const encSection = document.getElementById("encSection");
  const pemInput = document.getElementById("pemInput");
  const pemFileBtn = document.getElementById("pemFileBtn");
  const pemFileInput = document.getElementById("pemFileInput");
  const passInput = document.getElementById("passInput");
  const gunzipCheck = document.getElementById("gunzipCheck");
  const decryptBtn = document.getElementById("decryptBtn");
  const progressBar = document.getElementById("progressBar");
  const statusEl = document.getElementById("status");

  let selectedFile = null;
  let detectedMode = null;

  function setStatus(msg, cls) {
    statusEl.textContent = msg;
    statusEl.className = "status" + (cls ? " " + cls : "");
  }

  async function selectFile(file) {
    selectedFile = file;
    detectedMode = null;
    sealSection.classList.add("hidden");
    encSection.classList.add("hidden");
    modeBadge.classList.add("hidden");
    decryptBtn.disabled = true;
    setStatus("", "");

    if (!file) return;
    fileLabel.textContent = file.name + " (" + file.size.toLocaleString() + " bytes)";
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    detectedMode = detectBackupMode(head);

    if (detectedMode === "public_key") {
      modeBadge.textContent = "Detected: KPRNQSEAL1 (P-256 public-key encrypted)";
      modeBadge.classList.remove("hidden");
      sealSection.classList.remove("hidden");
      decryptBtn.disabled = false;
    } else if (detectedMode === "passphrase") {
      modeBadge.textContent = "Detected: KPRNQENC1 (PBKDF2 passphrase encrypted)";
      modeBadge.classList.remove("hidden");
      encSection.classList.remove("hidden");
      decryptBtn.disabled = false;
    } else {
      setStatus("Unrecognized file format. Expected KPRNQSEAL1 (.seal) or KPRNQENC1 (.enc).", "err");
    }
  }

  function outputFilename(origName, gunzipped) {
    let name = origName.replace(/\.(seal|enc)$/i, "");
    if (gunzipped && /\.gz$/i.test(name)) {
      name = name.replace(/\.gz$/i, "");
    }
    if (name === origName) name += ".decrypted";
    return name;
  }

  async function maybeGunzip(bytes) {
    const isGz = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (!isGz || !gunzipCheck.checked) return { bytes, gunzipped: false };
    if (typeof DecompressionStream !== "function") {
      return { bytes, gunzipped: false, note: "Browser lacks DecompressionStream; saved .gz as-is." };
    }
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return { bytes: new Uint8Array(ab), gunzipped: true };
  }

  dropZone.addEventListener("click", () => backupInput.click());
  dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); backupInput.click(); }
  });
  dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("active"); });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("active"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("active");
    if (e.dataTransfer && e.dataTransfer.files[0]) selectFile(e.dataTransfer.files[0]);
  });
  backupInput.addEventListener("change", () => {
    if (backupInput.files && backupInput.files[0]) selectFile(backupInput.files[0]);
  });

  pemFileBtn.addEventListener("click", () => pemFileInput.click());
  pemFileInput.addEventListener("change", async () => {
    const f = pemFileInput.files && pemFileInput.files[0];
    if (f) pemInput.value = await f.text();
  });

  decryptBtn.addEventListener("click", async () => {
    if (!selectedFile || !detectedMode) return;
    decryptBtn.disabled = true;
    progressBar.value = 0;
    progressBar.classList.remove("hidden");
    setStatus("Decrypting...", "");

    try {
      const buf = new Uint8Array(await selectedFile.arrayBuffer());
      const res = await decryptBackupBytes(buf, {
        privateKeyPem: pemInput.value,
        passphrase: passInput.value,
        onProgress: (pct) => { progressBar.value = pct; }
      });
      const out = await maybeGunzip(res.bytes);
      const outName = outputFilename(selectedFile.name, out.gunzipped);
      const blob = new Blob([out.bytes], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setStatus(
        "Decrypted successfully: " + outName + " (" + out.bytes.byteLength.toLocaleString() + " bytes)"
        + (out.note ? "\n" + out.note : ""),
        "ok"
      );
    } catch (err) {
      setStatus(err && err.message ? err.message : String(err), "err");
    } finally {
      decryptBtn.disabled = false;
    }
  });
})();
</script>
</body>
</html>
HTML;
    }
}
