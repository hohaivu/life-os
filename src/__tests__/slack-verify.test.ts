import crypto from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { verifySlackSignature } from "@/lib/slack/verify";

const SECRET = "test-slack-signing-secret-123456";

function signPayload(rawBody: string, timestamp: number, secret = SECRET): string {
  const base = `v0:${timestamp}:${rawBody}`;
  return `v0=${crypto.createHmac("sha256", secret).update(base, "utf8").digest("hex")}`;
}

describe("Slack request signature verification", () => {
  it("accepts a valid v0 HMAC signature within 5-minute window", () => {
    const now = 1_765_400_000;
    const rawBody = JSON.stringify({ type: "url_verification", challenge: "abc123" });
    const signature = signPayload(rawBody, now - 30);

    const valid = verifySlackSignature({
      signingSecret: SECRET,
      rawBody,
      timestampHeader: String(now - 30),
      signatureHeader: signature,
      nowSeconds: now,
    });

    expect(valid).toBe(true);
  });

  it("rejects tampered body", () => {
    const now = 1_765_400_000;
    const originalBody = JSON.stringify({ event: { text: "hello" } });
    const signature = signPayload(originalBody, now);

    const valid = verifySlackSignature({
      signingSecret: SECRET,
      rawBody: JSON.stringify({ event: { text: "tampered" } }),
      timestampHeader: String(now),
      signatureHeader: signature,
      nowSeconds: now,
    });

    expect(valid).toBe(false);
  });

  it("rejects missing headers or secret", () => {
    const now = 1_765_400_000;
    const rawBody = "payload=%7B%7D";
    const signature = signPayload(rawBody, now);

    expect(
      verifySlackSignature({
        signingSecret: SECRET,
        rawBody,
        timestampHeader: null,
        signatureHeader: signature,
        nowSeconds: now,
      }),
    ).toBe(false);

    expect(
      verifySlackSignature({
        signingSecret: SECRET,
        rawBody,
        timestampHeader: String(now),
        signatureHeader: null,
        nowSeconds: now,
      }),
    ).toBe(false);

    expect(
      verifySlackSignature({
        signingSecret: "",
        rawBody,
        timestampHeader: String(now),
        signatureHeader: signature,
        nowSeconds: now,
      }),
    ).toBe(false);
  });

  it("rejects expired timestamps older than 300 seconds", () => {
    const now = 1_765_400_000;
    const staleTs = now - 301;
    const rawBody = JSON.stringify({ type: "event_callback" });
    const signature = signPayload(rawBody, staleTs);

    expect(
      verifySlackSignature({
        signingSecret: SECRET,
        rawBody,
        timestampHeader: String(staleTs),
        signatureHeader: signature,
        nowSeconds: now,
      }),
    ).toBe(false);

    // Future timestamps beyond +300s are also rejected
    const futureTs = now + 301;
    expect(
      verifySlackSignature({
        signingSecret: SECRET,
        rawBody,
        timestampHeader: String(futureTs),
        signatureHeader: signPayload(rawBody, futureTs),
        nowSeconds: now,
      }),
    ).toBe(false);
  });
});
