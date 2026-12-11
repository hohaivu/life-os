import crypto from "node:crypto";

export interface VerifySlackSignatureInput {
  signingSecret?: string | null;
  rawBody: string;
  timestampHeader?: string | null;
  signatureHeader?: string | null;
  nowSeconds?: number;
  maxSkewSeconds?: number;
}

/**
 * Verifies a Slack request signature (`v0=<hex>`) using HMAC-SHA256 and `crypto.timingSafeEqual`,
 * rejecting requests with missing headers or timestamp skew > 300 seconds.
 */
export function verifySlackSignature(input: VerifySlackSignatureInput): boolean {
  const {
    signingSecret,
    rawBody,
    timestampHeader,
    signatureHeader,
    nowSeconds = Math.floor(Date.now() / 1000),
    maxSkewSeconds = 300,
  } = input;

  if (!signingSecret || !timestampHeader || !signatureHeader) {
    return false;
  }

  const trimmedTimestamp = timestampHeader.trim();
  if (!/^\d+$/.test(trimmedTimestamp)) {
    return false;
  }

  const timestamp = Number(trimmedTimestamp);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSeconds - timestamp) > maxSkewSeconds) {
    return false;
  }

  if (!signatureHeader.startsWith("v0=")) {
    return false;
  }

  const baseString = `v0:${trimmedTimestamp}:${rawBody}`;
  const expected = `v0=${crypto
    .createHmac("sha256", signingSecret)
    .update(baseString, "utf8")
    .digest("hex")}`;

  const sigBuf = Buffer.from(signatureHeader, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (sigBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}
