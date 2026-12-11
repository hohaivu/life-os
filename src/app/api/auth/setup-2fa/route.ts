import { db } from "@/lib/db";
import { ok, bad, parseBody, generateTOTPSecret, generateOTPAuthURL, verifyTOTP } from "@/lib/auth-utils";
import { requireAuth } from "@/lib/auth";
import { encryptSecret, decryptSecret } from "@/lib/crypto";
import { setup2faSchema } from "@/lib/validators";
import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

// POST /api/auth/setup-2fa — generate encrypted TOTP secret and return QR code URL
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, { allowPending2FA: true });
  if (!auth) return bad("Invalid or expired session", 401);

  const user = await db.user.findUnique({ where: { id: auth.userId } });
  if (!user) return bad("User not found", 401);

  // Prevent unverified pending-2FA sessions from overwriting an already-enabled 2FA secret
  if (user.totpVerified && !auth.twoFactorVerified) {
    return bad("Two-factor verification required", 401);
  }

  const rawBody = await parseBody<unknown>(req);
  const parsed = setup2faSchema.safeParse(rawBody);
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid 2FA setup payload");
  }
  const { action, token } = parsed.data;

  if (action === "confirm") {
    if (!token) return bad("Verification code is required");
    if (!user.totpSecret) return bad("No TOTP secret found. Please generate a new QR code.");

    const plainSecret = decryptSecret(user.totpSecret);
    const valid = verifyTOTP(token, plainSecret);
    if (!valid) return bad("Invalid code. Please try again.", 401);

    await db.user.update({
      where: { id: user.id },
      data: { totpVerified: true },
    });

    return ok({ success: true, message: "2FA enabled successfully" });
  }

  // Generate new TOTP secret and store encrypted
  const secret = generateTOTPSecret();
  const encryptedSecret = encryptSecret(secret);
  await db.user.update({
    where: { id: user.id },
    data: { totpSecret: encryptedSecret, totpVerified: false },
  });

  const otpauthUrl = generateOTPAuthURL(user.email, secret);

  return ok({
    secret,
    otpauthUrl,
    manualEntry: secret.match(/.{1,4}/g)?.join(" "),
  });
}
