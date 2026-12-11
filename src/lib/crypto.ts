import crypto from "node:crypto";

const PREFIX = "enc:v1:";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const DEV_FALLBACK_SEED = "lifeos-dev-encryption-key-do-not-use-in-production";

let warnedDevKey = false;

function parseKeyMaterial(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, "hex");
  }

  // Accept standard base64 / base64url encoding of 32 bytes
  try {
    const decoded = Buffer.from(trimmed, "base64");
    if (
      decoded.length === 32 &&
      decoded.toString("base64").replace(/=+$/, "") === trimmed.replace(/=+$/, "")
    ) {
      return decoded;
    }
    if (decoded.length === 32) {
      return decoded;
    }
  } catch {
    return null;
  }

  return null;
}

export function getEncryptionKey(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY;
  const isProd = process.env.NODE_ENV === "production";

  if (raw) {
    const parsed = parseKeyMaterial(raw);
    if (parsed) return parsed;
    if (isProd) {
      throw new Error("APP_ENCRYPTION_KEY must be a 32-byte key encoded as 64 hex chars or base64");
    }
  }

  if (isProd) {
    throw new Error("APP_ENCRYPTION_KEY must be set in production");
  }

  if (!warnedDevKey) {
    warnedDevKey = true;
    console.warn(
      "[crypto] APP_ENCRYPTION_KEY missing or invalid; using deterministic dev fallback key.",
    );
  }

  return crypto.createHash("sha256").update(DEV_FALLBACK_SEED).digest();
}

export function encryptSecret(plain: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(enc: string): string {
  if (!enc.startsWith(PREFIX)) {
    return enc;
  }

  const rest = enc.slice(PREFIX.length);
  const parts = rest.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted secret format");
  }

  const [ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(cipherB64, "base64");

  if (iv.length !== IV_LENGTH || tag.length !== AUTH_TAG_LENGTH) {
    throw new Error("Invalid encrypted secret parameters");
  }

  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
