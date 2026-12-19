import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildStableAssetUrl,
  generateManifestObject,
  normalizeSignatureText,
  validateReleaseAssetUrl,
  validateSignatureText,
} from "./generate-updater-manifest.mjs";

const SAMPLE_SIG_RAW =
  "untrusted comment: signature from tauri secret key\nRWQf6LRCGA9i53mlYecO4IzT51TGPpvW5+7rK0mN5f1R2aB3cD4eF5gH6iJ7kL8mN9oP0qR1sT2uV3wX4yZ5aB6cD7eF8g==";

describe("generate-updater-manifest", () => {
  it("normalizes both raw and base64-wrapped minisign signatures", () => {
    const b64 = Buffer.from(SAMPLE_SIG_RAW, "utf8").toString("base64");
    assert.equal(normalizeSignatureText(SAMPLE_SIG_RAW), SAMPLE_SIG_RAW);
    assert.equal(normalizeSignatureText(b64), SAMPLE_SIG_RAW);
    assert.equal(validateSignatureText(b64), SAMPLE_SIG_RAW);
  });

  it("rejects empty or malformed signatures", () => {
    assert.throws(() => validateSignatureText(""), /empty/);
    assert.throws(() => validateSignatureText("not a valid header\nAAAA"), /untrusted comment/);
    assert.throws(() => validateSignatureText("untrusted comment: ok"), /comment header and signature payload/);
    assert.throws(() => validateSignatureText("untrusted comment: ok\n***invalid-base64***"), /Base64/);
  });

  it("generates manifest with fixed GitHub Release asset URL and rejects invalid filenames or URLs", () => {
    const manifest = generateManifestObject({
      version: "0.10.0",
      assetFileName: "ASR-Composer_0.10.0_x64-setup.exe",
      signatureText: Buffer.from(SAMPLE_SIG_RAW, "utf8").toString("base64"),
      pubDate: "2026-12-17T00:00:00.000Z",
    });

    assert.equal(manifest.version, "0.10.0");
    assert.equal(
      manifest.platforms["windows-x86_64"].url,
      "https://github.com/soheidon/ASR-Composer/releases/download/v0.10.0/ASR-Composer_0.10.0_x64-setup.exe",
    );
    assert.equal(
      manifest.platforms["windows-x86_64"].signature,
      Buffer.from(SAMPLE_SIG_RAW, "utf8").toString("base64"),
    );

    assert.throws(
      () => buildStableAssetUrl("0.10.0", "ASR Composer_0.10.0_x64-setup.exe"),
      /Asset filename must be/,
    );
    assert.throws(
      () => validateReleaseAssetUrl("0.10.0", "http://github.com/soheidon/ASR-Composer/releases/download/v0.10.0/ASR-Composer_0.10.0_x64-setup.exe"),
      /HTTPS/,
    );
    assert.throws(
      () => validateReleaseAssetUrl("0.10.0", "https://evil.example.com/ASR-Composer_0.10.0_x64-setup.exe"),
      /does not match fixed/,
    );
    assert.throws(
      () => validateReleaseAssetUrl("0.10.0", "https://github.com/soheidon/ASR-Composer/releases/download/v0.10.0/..%2fASR-Composer_0.10.0_x64-setup.exe"),
      /path traversal/,
    );
  });

  it("supports multi-platform manifest generation with darwin-aarch64", () => {
    const sigB64 = Buffer.from(SAMPLE_SIG_RAW, "utf8").toString("base64");
    const manifest = generateManifestObject({
      version: "0.11.0",
      assetFileName: "ASR-Composer_0.11.0_x64-setup.exe",
      signatureText: sigB64,
      macAssetFileName: "ASR-Composer_0.11.0_aarch64.app.tar.gz",
      macSignatureText: sigB64,
      pubDate: "2026-12-19T00:00:00.000Z",
    });

    assert.equal(
      manifest.platforms["windows-x86_64"].url,
      "https://github.com/soheidon/ASR-Composer/releases/download/v0.11.0/ASR-Composer_0.11.0_x64-setup.exe",
    );
    assert.equal(
      manifest.platforms["darwin-aarch64"].url,
      "https://github.com/soheidon/ASR-Composer/releases/download/v0.11.0/ASR-Composer_0.11.0_aarch64.app.tar.gz",
    );
    assert.equal(manifest.platforms["darwin-aarch64"].signature, sigB64);

    assert.throws(
      () =>
        generateManifestObject({
          version: "0.11.0",
          assetFileName: "ASR-Composer_0.11.0_x64-setup.exe",
          signatureText: sigB64,
          macAssetFileName: "ASR-Composer_0.11.0_aarch64.app.tar.gz",
        }),
      /Both macAssetFileName and macSignatureText/,
    );
  });
});
