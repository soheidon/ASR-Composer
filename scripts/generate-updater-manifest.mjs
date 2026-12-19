import { readFile, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function normalizeSignatureText(signatureText) {
  if (typeof signatureText !== "string") return "";
  const trimmed = signatureText.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith("untrusted comment:")) {
    return trimmed;
  }

  try {
    const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
    if (decoded.startsWith("untrusted comment:")) {
      return decoded;
    }
  } catch {
    // Fall through to validation failure
  }
  return trimmed;
}

export function validateSignatureText(rawSignature) {
  const normalized = normalizeSignatureText(rawSignature);
  if (!normalized) {
    throw new Error("Signature must not be empty");
  }
  const lines = normalized.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) {
    throw new Error("Normalized signature must contain comment header and signature payload");
  }
  if (!lines[0].startsWith("untrusted comment:")) {
    throw new Error("Normalized signature must begin with 'untrusted comment:'");
  }
  const sigLine = lines[1];
  if (!sigLine || sigLine.length % 4 !== 0 || !BASE64_RE.test(sigLine)) {
    throw new Error("Normalized signature payload line must be valid non-empty Base64");
  }
  const decodedBytes = Buffer.from(sigLine, "base64");
  if (decodedBytes.length === 0) {
    throw new Error("Normalized signature payload decoded to empty bytes");
  }
  return normalized;
}

const PLATFORM_ASSET_NAMES = {
  "windows-x86_64": (version) => `ASR-Composer_${version}_x64-setup.exe`,
  "darwin-aarch64": (version) => `ASR-Composer_${version}_aarch64.app.tar.gz`,
};

export function buildStableAssetUrl(version, assetFileName, platform = "windows-x86_64") {
  if (!SEMVER_RE.test(version ?? "")) {
    throw new Error(`Invalid version '${version}'; expected X.Y.Z`);
  }
  const makeExpectedName = PLATFORM_ASSET_NAMES[platform];
  if (!makeExpectedName) {
    throw new Error(`Unsupported updater platform '${platform}'`);
  }
  const expectedName = makeExpectedName(version);
  if (assetFileName !== expectedName) {
    throw new Error(`Asset filename must be '${expectedName}', got '${assetFileName}'`);
  }
  const urlString = `https://github.com/soheidon/ASR-Composer/releases/download/v${version}/${expectedName}`;
  validateReleaseAssetUrl(version, urlString, platform);
  return urlString;
}

export function validateReleaseAssetUrl(version, assetUrl, platform = "windows-x86_64") {
  if (!SEMVER_RE.test(version ?? "")) {
    throw new Error(`Invalid version '${version}'; expected X.Y.Z`);
  }
  const makeExpectedName = PLATFORM_ASSET_NAMES[platform];
  if (!makeExpectedName) {
    throw new Error(`Unsupported updater platform '${platform}'`);
  }
  let url;
  try {
    url = new URL(assetUrl);
  } catch {
    throw new Error("Asset URL must be a valid HTTPS URL");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("Asset URL must be HTTPS without credentials, query, or fragment");
  }
  if (/%2f|%5c|(?:^|\/)(?:\.|%2e){2}(?:\/|%2f|%5c|$)/i.test(assetUrl)) {
    throw new Error("Asset URL must not contain path traversal or encoded separators");
  }
  const escapedVersion = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedName = makeExpectedName(version).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expectedRe = new RegExp(
    `^https://github\\.com/soheidon/ASR-Composer/releases/download/v${escapedVersion}/${escapedName}$`,
  );
  if (!expectedRe.test(assetUrl)) {
    throw new Error("Asset URL does not match fixed GitHub Release asset path for this version");
  }
}

export function generateManifestObject({
  version,
  assetFileName,
  signatureText,
  macAssetFileName,
  macSignatureText,
  notes,
  pubDate,
}) {
  const normalizedSignature = validateSignatureText(signatureText);
  const signature = Buffer.from(normalizedSignature, "utf8").toString("base64");
  const url = buildStableAssetUrl(version, assetFileName, "windows-x86_64");
  const platforms = {
    "windows-x86_64": {
      signature,
      url,
    },
  };

  if (Boolean(macAssetFileName) !== Boolean(macSignatureText)) {
    throw new Error("Both macAssetFileName and macSignatureText must be provided together");
  }
  if (macAssetFileName && macSignatureText) {
    const normalizedMacSig = validateSignatureText(macSignatureText);
    const macSignature = Buffer.from(normalizedMacSig, "utf8").toString("base64");
    const macUrl = buildStableAssetUrl(version, macAssetFileName, "darwin-aarch64");
    platforms["darwin-aarch64"] = {
      signature: macSignature,
      url: macUrl,
    };
  }

  return {
    version,
    notes: notes ?? `ASR Composer v${version}`,
    pub_date: pubDate ?? new Date().toISOString(),
    platforms,
  };
}

function parseCliArgs(argv) {
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--") && i + 1 < argv.length) {
      parsed[token.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return parsed;
}

async function runCli() {
  const args = parseCliArgs(process.argv.slice(2));
  const version = args.version;
  const installerPath = args.installer;
  const sigPath = args.sig;
  const macInstallerPath = args["mac-installer"];
  const macSigPath = args["mac-sig"];
  const outputPath = args.output;
  const notes = args.notes;

  if (!version || !installerPath || !sigPath || !outputPath) {
    console.error("Usage: node generate-updater-manifest.mjs --version <X.Y.Z> --installer <path> --sig <path> [--mac-installer <path> --mac-sig <path>] --output <path> [--notes <text>]");
    process.exitCode = 1;
    return;
  }
  if (Boolean(macInstallerPath) !== Boolean(macSigPath)) {
    console.error("Both --mac-installer and --mac-sig must be provided together");
    process.exitCode = 1;
    return;
  }

  const rawSig = await readFile(resolve(sigPath), "utf8");
  const rawMacSig = macSigPath ? await readFile(resolve(macSigPath), "utf8") : undefined;
  const manifest = generateManifestObject({
    version,
    assetFileName: basename(installerPath),
    signatureText: rawSig,
    macAssetFileName: macInstallerPath ? basename(macInstallerPath) : undefined,
    macSignatureText: rawMacSig,
    notes,
  });

  await writeFile(resolve(outputPath), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Generated updater manifest at ${resolve(outputPath)} for v${version}`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  runCli().catch((err) => {
    console.error(`Updater manifest error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
