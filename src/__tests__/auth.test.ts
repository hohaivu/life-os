import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mockDb = {
  apiToken: {
    findFirst: vi.fn(),
    update: vi.fn(),
  },
  user: {
    count: vi.fn(),
    create: vi.fn(),
    findUnique: vi.fn(),
  },
  qrLoginToken: {
    deleteMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
};

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

interface RegisterRouteServerHandlers {
  POST?: (ctx: { request: Request }) => Promise<Response>;
}

async function getRegisterPostHandler() {
  const { Route } = await import("@/routes/api/auth/register");
  const server = Route.options.server as { handlers?: RegisterRouteServerHandlers } | undefined;
  const post = server?.handlers?.POST;
  if (!post) throw new Error("RegisterRoute POST handler is missing");
  return post;
}

describe("auth & crypto hardening", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...origEnv };
    delete process.env.SESSION_SECRET;
    delete process.env.APP_ENCRYPTION_KEY;
    delete process.env.COOKIE_SECURE;
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it("encrypts and decrypts secrets with AES-256-GCM (hex & base64 keys) and falls back on legacy plaintext", async () => {
    const { encryptSecret, decryptSecret } = await import("@/lib/crypto");

    // 64-char hex key
    process.env.APP_ENCRYPTION_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const enc1 = encryptSecret("JBSWY3DPEHPK3PXP");
    const enc2 = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(enc1).toMatch(/^enc:v1:/);
    expect(enc1).not.toBe(enc2); // random IV
    expect(decryptSecret(enc1)).toBe("JBSWY3DPEHPK3PXP");

    // 32-byte base64 key
    process.env.APP_ENCRYPTION_KEY = crypto.randomBytes(32).toString("base64");
    const encB64 = encryptSecret("sk-test-12345");
    expect(decryptSecret(encB64)).toBe("sk-test-12345");

    // Legacy plaintext fallback
    expect(decryptSecret("LEGACY_PLAINTEXT_SECRET")).toBe("LEGACY_PLAINTEXT_SECRET");
  });

  it("throws in production when APP_ENCRYPTION_KEY or SESSION_SECRET is missing or default", async () => {
    const { encryptSecret } = await import("@/lib/crypto");
    const { createSession, DEV_SESSION_SECRET } = await import("@/lib/auth");

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    expect(() => encryptSecret("secret")).toThrow();

    expect(() => createSession("u1", "a@b.com", true)).toThrow();
    process.env.SESSION_SECRET = DEV_SESSION_SECRET;
    expect(() => createSession("u1", "a@b.com", true)).toThrow();
  });

  it("verifies valid signed sessions and rejects forged or expired cookies using timingSafeEqual", async () => {
    const { createSession, verifySession, buildSessionCookie } = await import("@/lib/auth");
    process.env.SESSION_SECRET = "super-secret-test-key-32-bytes-long";

    const spyTimingSafe = vi.spyOn(crypto, "timingSafeEqual");
    const token = createSession("user-1", "user@example.com", true);
    const verified = verifySession(token);

    expect(verified).not.toBeNull();
    expect(verified?.userId).toBe("user-1");
    expect(verified?.twoFactorVerified).toBe(true);
    expect(spyTimingSafe).toHaveBeenCalled();

    // Forged signature
    const decoded = Buffer.from(token, "base64url").toString("utf8");
    const lastDot = decoded.lastIndexOf(".");
    const tamperedPayload = decoded.slice(0, lastDot).replace("user-1", "admin-1");
    const forgedToken = Buffer.from(`${tamperedPayload}.${decoded.slice(lastDot + 1)}`).toString(
      "base64url",
    );
    expect(verifySession(forgedToken)).toBeNull();
    expect(verifySession("lifeos-session=fake")).toBeNull();

    // Expired token
    const expiredPayload = JSON.stringify({
      userId: "user-1",
      email: "user@example.com",
      twoFactorVerified: true,
      createdAt: Date.now() - 10000,
      expiresAt: Date.now() - 1000,
    });
    const sig = crypto
      .createHmac("sha256", process.env.SESSION_SECRET)
      .update(expiredPayload)
      .digest("hex");
    const expiredToken = Buffer.from(`${expiredPayload}.${sig}`).toString("base64url");
    expect(verifySession(expiredToken)).toBeNull();

    // Cookie flags
    expect(buildSessionCookie("abc", 600)).toBe(
      "lifeos-session=abc; Path=/; HttpOnly; SameSite=Lax; Max-Age=600",
    );
    process.env.COOKIE_SECURE = "true";
    expect(buildSessionCookie("abc", 600)).toContain("; Secure");
  });

  it("requireAuth rejects unverified 2FA unless allowPending2FA and validates Bearer tokens via SHA-256", async () => {
    const { createSession, requireAuth } = await import("@/lib/auth");
    process.env.SESSION_SECRET = "super-secret-test-key-32-bytes-long";

    const pendingToken = createSession("user-1", "user@example.com", false);
    const pendingReq = new Request("http://localhost/api/items", {
      headers: { cookie: `lifeos-session=${pendingToken}` },
    });

    expect(await requireAuth(pendingReq)).toBeNull();
    const pendingAllowed = await requireAuth(pendingReq, { allowPending2FA: true });
    expect(pendingAllowed?.userId).toBe("user-1");
    expect(pendingAllowed?.twoFactorVerified).toBe(false);

    // Valid Bearer API token
    const rawBearer = "los_live_secret_token_xyz";
    const expectedHash = crypto.createHash("sha256").update(rawBearer).digest("hex");
    mockDb.apiToken.findFirst.mockResolvedValueOnce({
      id: "tok-1",
      name: "Shortcuts",
      tokenHash: expectedHash,
      revokedAt: null,
    });
    mockDb.apiToken.update.mockResolvedValueOnce({});

    const bearerReq = new Request("http://localhost/api/items", {
      headers: { authorization: `Bearer ${rawBearer}` },
    });
    const bearerAuth = await requireAuth(bearerReq, { allowApiToken: true });
    expect(mockDb.apiToken.findFirst).toHaveBeenCalledWith({
      where: { tokenHash: expectedHash, revokedAt: null },
    });
    expect(bearerAuth).toEqual({
      userId: "api-token",
      tokenId: "tok-1",
      twoFactorVerified: true,
      via: "api-token",
      scope: "full",
    });

    // Revoked or unknown Bearer token
    mockDb.apiToken.findFirst.mockResolvedValueOnce(null);
    const badBearerReq = new Request("http://localhost/api/items", {
      headers: { authorization: "Bearer wrong-token" },
    });
    expect(await requireAuth(badBearerReq, { allowApiToken: true })).toBeNull();
  });

  it("requireAuth enforces token scope: read tokens only on GET/HEAD unless the handler enforces scope", async () => {
    const { createSession, requireAuth } = await import("@/lib/auth");
    process.env.SESSION_SECRET = "super-secret-test-key-32-bytes-long";
    mockDb.apiToken.update.mockResolvedValue({});
    const bearer = (method: string) =>
      new Request("http://localhost/api/items", {
        method,
        headers: { authorization: "Bearer los_scope_token" },
      });
    const tokenRow = (scope: string) => ({ id: `tok-${scope}`, scope, revokedAt: null });

    mockDb.apiToken.findFirst.mockResolvedValueOnce(tokenRow("read"));
    expect(await requireAuth(bearer("POST"), { allowApiToken: true })).toBeNull();
    expect(mockDb.apiToken.update).not.toHaveBeenCalled();

    mockDb.apiToken.findFirst.mockResolvedValueOnce(tokenRow("read"));
    expect(await requireAuth(bearer("GET"), { allowApiToken: true })).toMatchObject({
      tokenId: "tok-read",
      scope: "read",
    });

    mockDb.apiToken.findFirst.mockResolvedValueOnce(tokenRow("read"));
    expect(
      await requireAuth(bearer("POST"), { allowApiToken: true, scopeEnforcedByHandler: true }),
    ).toMatchObject({ tokenId: "tok-read", scope: "read" });

    mockDb.apiToken.findFirst.mockResolvedValueOnce(tokenRow("full"));
    expect(await requireAuth(bearer("DELETE"), { allowApiToken: true })).toMatchObject({
      tokenId: "tok-full",
      scope: "full",
    });

    const sessionReq = new Request("http://localhost/api/items", {
      method: "POST",
      headers: { cookie: `lifeos-session=${createSession("user-1", "user@example.com", true)}` },
    });
    expect(await requireAuth(sessionReq)).toMatchObject({ via: "session", scope: "full" });
  });

  it("checkRequestAuth verifies session via Web Crypto, blocks pending 2FA on /app and /api/items, and passes Bearer requests", async () => {
    const { createSession } = await import("@/lib/auth");
    const { checkRequestAuth } = await import("@/lib/auth-middleware");
    process.env.SESSION_SECRET = "super-secret-test-key-32-bytes-long";

    // Unauthenticated API request -> 401
    const unauthApi = new Request("http://localhost:3000/api/items");
    const resUnauth = await checkRequestAuth(unauthApi);
    expect(resUnauth).not.toBeNull();
    expect(resUnauth?.status).toBe(401);

    // Forged cookie -> 401
    const forgedApi = new Request("http://localhost:3000/api/items", {
      headers: { cookie: "lifeos-session=fake" },
    });
    const resForged = await checkRequestAuth(forgedApi);
    expect(resForged).not.toBeNull();
    expect(resForged?.status).toBe(401);

    // Pending 2FA cookie blocked on /api/items and /app, allowed on /api/auth/verify
    const pendingToken = createSession("u1", "a@b.com", false);
    const pendingItems = new Request("http://localhost:3000/api/items", {
      headers: { cookie: `lifeos-session=${pendingToken}` },
    });
    const resPendingItems = await checkRequestAuth(pendingItems);
    expect(resPendingItems).not.toBeNull();
    expect(resPendingItems?.status).toBe(401);

    const pendingApp = new Request("http://localhost:3000/app", {
      headers: { cookie: `lifeos-session=${pendingToken}` },
    });
    const resPendingApp = await checkRequestAuth(pendingApp);
    expect(resPendingApp).not.toBeNull();
    expect(resPendingApp?.status).toBe(307);
    expect(resPendingApp?.headers.get("location")).toContain("/login");

    const pendingVerify = new Request("http://localhost:3000/api/auth/verify", {
      headers: { cookie: `lifeos-session=${pendingToken}` },
    });
    expect(await checkRequestAuth(pendingVerify)).toBeNull();

    // Verified cookie allowed on /api/items
    const verifiedToken = createSession("u1", "a@b.com", true);
    const verifiedItems = new Request("http://localhost:3000/api/items", {
      headers: { cookie: `lifeos-session=${verifiedToken}` },
    });
    expect(await checkRequestAuth(verifiedItems)).toBeNull();

    // Bearer token passes through auth middleware to route handler
    const bearerItems = new Request("http://localhost:3000/api/items", {
      headers: { authorization: "Bearer some-token" },
    });
    expect(await checkRequestAuth(bearerItems)).toBeNull();
  });

  it("QR login confirm unconditionally enforces email + password credentials", async () => {
    const { POST } = await import("@/routes/api/auth/qr-login");
    const { hashPassword } = await import("@/lib/auth");

    mockDb.qrLoginToken.deleteMany.mockResolvedValue({ count: 0 });

    // Missing credentials -> 401
    const noCredsReq = new Request("http://localhost:3000/api/auth/qr-login", {
      method: "POST",
      body: JSON.stringify({ action: "confirm", token: "tok123" }),
      headers: { "content-type": "application/json" },
    });
    const noCredsRes = await POST(noCredsReq);
    expect(noCredsRes.status).toBe(401);

    // Wrong password -> 401
    const realHash = await hashPassword("CorrectPass123");
    mockDb.user.findUnique.mockResolvedValueOnce({
      id: "u1",
      email: "user@example.com",
      passwordHash: realHash,
    });
    const badPassReq = new Request("http://localhost:3000/api/auth/qr-login", {
      method: "POST",
      body: JSON.stringify({
        action: "confirm",
        token: "tok123",
        email: "user@example.com",
        password: "WrongPassword",
      }),
      headers: { "content-type": "application/json" },
    });
    const badPassRes = await POST(badPassReq);
    expect(badPassRes.status).toBe(401);

    // Valid credentials + valid DB token -> 200 & sets cookie
    mockDb.user.findUnique.mockResolvedValueOnce({
      id: "u1",
      email: "user@example.com",
      passwordHash: realHash,
    });
    mockDb.qrLoginToken.findUnique.mockResolvedValueOnce({
      token: "tok123",
      userId: "u1",
      email: "user@example.com",
      confirmed: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    mockDb.qrLoginToken.update.mockResolvedValueOnce({});

    const okReq = new Request("http://localhost:3000/api/auth/qr-login", {
      method: "POST",
      body: JSON.stringify({
        action: "confirm",
        token: "tok123",
        email: "user@example.com",
        password: "CorrectPass123",
      }),
      headers: { "content-type": "application/json" },
    });
    const okRes = await POST(okReq);
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("set-cookie")).toContain("lifeos-session=");
  });

  it("POST /api/auth/register refuses every request with 403 and creates no user once a user exists", async () => {
    process.env.SESSION_SECRET = "super-secret-test-key-32-bytes-long";
    const post = await getRegisterPostHandler();

    mockDb.user.count.mockResolvedValueOnce(1);
    const validReq = new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        email: "intruder@example.com",
        password: "Password123",
        name: "Intruder",
      }),
      headers: { "content-type": "application/json" },
    });
    const validRes = await post({ request: validReq });
    expect(validRes.status).toBe(403);
    expect(await validRes.json()).toEqual({ error: "Registration is closed" });
    expect(validRes.headers.get("set-cookie")).toBeNull();
    expect(mockDb.user.create).not.toHaveBeenCalled();
    expect(mockDb.user.findUnique).not.toHaveBeenCalled();

    mockDb.user.count.mockResolvedValueOnce(1);
    const invalidReq = new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      body: JSON.stringify({}),
      headers: { "content-type": "application/json" },
    });
    const invalidRes = await post({ request: invalidReq });
    expect(invalidRes.status).toBe(403);
    expect(await invalidRes.json()).toEqual({ error: "Registration is closed" });
    expect(mockDb.user.create).not.toHaveBeenCalled();
  });

  it("POST /api/auth/register creates the first owner account when no user exists", async () => {
    process.env.SESSION_SECRET = "super-secret-test-key-32-bytes-long";
    const { verifyPassword, verifySession } = await import("@/lib/auth");
    const post = await getRegisterPostHandler();

    mockDb.user.count.mockResolvedValueOnce(0);
    mockDb.user.findUnique.mockResolvedValueOnce(null);
    mockDb.user.create.mockImplementationOnce(
      async ({
        data,
      }: {
        data: {
          email: string;
          name: string | null;
          passwordHash: string;
          totpVerified: boolean;
        };
      }) => ({
        id: "owner-1",
        ...data,
      }),
    );

    const req = new Request("http://localhost:3000/api/auth/register", {
      method: "POST",
      body: JSON.stringify({
        email: "Owner@Example.com",
        password: "Password123",
        name: "Owner",
      }),
      headers: { "content-type": "application/json" },
    });
    const res = await post({ request: req });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      authenticated: true,
      email: "owner@example.com",
      name: "Owner",
    });

    expect(mockDb.user.count).toHaveBeenCalledTimes(1);
    expect(mockDb.user.create).toHaveBeenCalledTimes(1);
    const createArg = mockDb.user.create.mock.calls[0]?.[0] as {
      data: {
        email: string;
        name: string | null;
        passwordHash: string;
        totpVerified: boolean;
      };
    };
    expect(createArg.data.email).toBe("owner@example.com");
    expect(createArg.data.name).toBe("Owner");
    expect(createArg.data.totpVerified).toBe(false);
    expect(createArg.data.passwordHash).not.toBe("Password123");
    expect(await verifyPassword("Password123", createArg.data.passwordHash)).toBe(true);

    const setCookie = res.headers.get("set-cookie");
    expect(setCookie).toContain("lifeos-session=");
    const tokenMatch = setCookie?.match(/^lifeos-session=([^;]+)/);
    const sessionToken = tokenMatch?.[1] ?? "";
    expect(sessionToken).not.toBe("");
    const session = verifySession(sessionToken);
    expect(session).toMatchObject({
      userId: "owner-1",
      email: "owner@example.com",
      twoFactorVerified: true,
    });
  });
});
