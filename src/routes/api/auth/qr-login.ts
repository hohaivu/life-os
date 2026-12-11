import crypto from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { bad, getRequestOrigin, getSearchParams, ok, parseBody } from "@/lib/api";
import { buildSessionCookie, createSession, requireAuth, verifyPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { qrLoginSchema, type QrLoginInput } from "@/lib/validators";

const QR_TTL_MS = 5 * 60 * 1000;

async function cleanupExpiredQrTokens() {
  await db.qrLoginToken
    .deleteMany({
      where: { expiresAt: { lt: new Date() } },
    })
    .catch(() => {});
}

// POST /api/auth/qr-login — generate a QR login token (laptop) or confirm it (phone)
export async function POST(req: Request): Promise<Response> {
  await cleanupExpiredQrTokens();

  const rawBody = await parseBody<Partial<QrLoginInput>>(req);
  const parsed = qrLoginSchema.safeParse({
    action: rawBody.action || undefined,
    token: rawBody.token || undefined,
    email: rawBody.email || undefined,
    password: rawBody.password || undefined,
  });
  if (!parsed.success) {
    return bad(parsed.error.issues[0]?.message || "Invalid QR login payload");
  }
  const { email, password, action, token: confirmToken } = parsed.data;

  // Phone confirming QR login — unconditionally require valid email + password
  if (action === "confirm") {
    if (!confirmToken) return bad("Token is required");
    if (!email || !password) {
      return bad("Email and password are required", 401);
    }

    const user = await db.user.findUnique({
      where: { email: email.toLowerCase() },
    });
    if (!user) return bad("Invalid credentials", 401);

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) return bad("Invalid credentials", 401);

    const entry = await db.qrLoginToken.findUnique({ where: { token: confirmToken } });
    if (!entry) return bad("Invalid or expired token", 404);

    if (entry.expiresAt.getTime() < Date.now()) {
      await db.qrLoginToken.delete({ where: { token: entry.token } }).catch(() => {});
      return bad("QR code expired. Please generate a new one.", 410);
    }

    if (entry.userId !== user.id) {
      return bad("This QR code belongs to a different account", 403);
    }

    await db.qrLoginToken.update({
      where: { token: entry.token },
      data: { confirmed: true },
    });

    const session = createSession(entry.userId, entry.email, true);
    const res = ok({ authenticated: true, email: entry.email });
    res.headers.set("Set-Cookie", buildSessionCookie(session, 604800));
    return res;
  }

  // Generate QR login token: require either verified session or valid credentials
  let userId: string;
  let userEmail: string;

  if (!email || !password) {
    const auth = await requireAuth(req);
    if (!auth || !auth.email) return bad("Email and password are required", 401);
    userId = auth.userId;
    userEmail = auth.email;
  } else {
    const user = await db.user.findUnique({
      where: { email: email.toLowerCase() },
    });
    if (!user) return bad("Invalid email or password", 401);
    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) return bad("Invalid email or password", 401);
    userId = user.id;
    userEmail = user.email;
  }

  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + QR_TTL_MS);

  await db.qrLoginToken.create({
    data: {
      token,
      userId,
      email: userEmail,
      confirmed: false,
      expiresAt,
    },
  });

  const qrUrl = `${getRequestOrigin(req)}/login?qr=${token}`;
  return ok({ token, qrUrl });
}

// GET /api/auth/qr-login?token=xxx — check if QR was scanned (polling)
export async function GET(req: Request): Promise<Response> {
  await cleanupExpiredQrTokens();

  const token = getSearchParams(req).get("token");
  if (!token) return bad("Token is required");

  const entry = await db.qrLoginToken.findUnique({ where: { token } });
  if (!entry) return ok({ expired: true });

  if (entry.expiresAt.getTime() < Date.now()) {
    await db.qrLoginToken.delete({ where: { token: entry.token } }).catch(() => {});
    return ok({ expired: true });
  }

  if (entry.confirmed) {
    await db.qrLoginToken.delete({ where: { token: entry.token } }).catch(() => {});
    const session = createSession(entry.userId, entry.email, true);
    const res = ok({ confirmed: true, email: entry.email });
    res.headers.set("Set-Cookie", buildSessionCookie(session, 604800));
    return res;
  }

  return ok({ confirmed: false, waiting: true });
}

export const Route = createFileRoute("/api/auth/qr-login")({
  server: {
    handlers: {
      GET: ({ request }) => GET(request),
      POST: ({ request }) => POST(request),
    },
  },
});
