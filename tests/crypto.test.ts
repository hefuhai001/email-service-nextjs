import { beforeAll, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, generateApiKey, sha256Hex } from "@/lib/crypto";

beforeAll(() => {
  process.env.ENCRYPTION_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
});

describe("secret encryption", () => {
  it("round-trips a secret", () => {
    const payload = encryptSecret("super-secret-password");
    expect(payload).not.toContain("super-secret-password");
    expect(payload.startsWith("v1:")).toBe(true);
    expect(decryptSecret(payload)).toBe("super-secret-password");
  });

  it("produces a different ciphertext each time", () => {
    expect(encryptSecret("same")).not.toBe(encryptSecret("same"));
  });

  it("handles empty values", () => {
    expect(encryptSecret("")).toBe("");
    expect(decryptSecret("")).toBe("");
  });

  it("rejects tampered payloads", () => {
    const payload = encryptSecret("secret");
    const parts = payload.split(":");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decryptSecret(parts.join(":"))).toThrow();
  });
});

describe("API keys", () => {
  it("generates a prefixed key with a matching hash", () => {
    const key = generateApiKey();
    expect(key.plaintext.startsWith("esk_")).toBe(true);
    expect(key.prefix).toBe(key.plaintext.slice(0, 12));
    expect(key.hash).toBe(sha256Hex(key.plaintext));
    expect(key.hash).toHaveLength(64);
  });

  it("generates unique keys", () => {
    expect(generateApiKey().plaintext).not.toBe(generateApiKey().plaintext);
  });
});
