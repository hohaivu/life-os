import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface StoredToken {
  id: string;
  name: string;
  tokenHash: string;
  scope: string;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

const { mockStore, mockDb, requireAuthSpy } = vi.hoisted(() => {
  const store: StoredToken[] = [];

  function applySelect(row: StoredToken, select?: Record<string, boolean>) {
    if (!select) return { ...row };
    const out: Record<string, unknown> = {};
    for (const [key, enabled] of Object.entries(select)) {
      if (enabled) {
        out[key] = row[key as keyof StoredToken];
      }
    }
    return out;
  }

  let seq = 0;

  const db = {
    apiToken: {
      findMany: vi.fn(
        async (args?: {
          orderBy?: { createdAt?: "asc" | "desc" };
          select?: Record<string, boolean>;
        }) => {
          const sorted = [...store].sort((a, b) =>
            args?.orderBy?.createdAt === "asc"
              ? a.createdAt.getTime() - b.createdAt.getTime()
              : b.createdAt.getTime() - a.createdAt.getTime(),
          );
          return sorted.map((row) => applySelect(row, args?.select));
        },
      ),
      create: vi.fn(
        async (args: {
          data: { name: string; tokenHash: string; scope?: string };
          select?: Record<string, boolean>;
        }) => {
          seq += 1;
          const row: StoredToken = {
            id: `tok-${seq}`,
            name: args.data.name,
            tokenHash: args.data.tokenHash,
            scope: args.data.scope ?? "full",
            lastUsedAt: null,
            revokedAt: null,
            createdAt: new Date(Date.now() + seq * 1000),
          };
          store.push(row);
          return applySelect(row, args.select);
        },
      ),
      findUnique: vi.fn(
        async (args: { where: { id: string }; select?: Record<string, boolean> }) => {
          const row = store.find((t) => t.id === args.where.id);
          return row ? applySelect(row, args.select) : null;
        },
      ),
      findFirst: vi.fn(
        async (args: {
          where: { tokenHash?: string; revokedAt?: null | Date };
          select?: Record<string, boolean>;
        }) => {
          const row = store.find((t) => {
            if (args.where.tokenHash !== undefined && t.tokenHash !== args.where.tokenHash) {
              return false;
            }
            if (args.where.revokedAt === null && t.revokedAt !== null) {
              return false;
            }
            return true;
          });
          return row ? applySelect(row, args.select) : null;
        },
      ),
      update: vi.fn(
        async (args: {
          where: { id: string };
          data: Partial<Pick<StoredToken, "revokedAt" | "lastUsedAt">>;
          select?: Record<string, boolean>;
        }) => {
          const row = store.find((t) => t.id === args.where.id);
          if (!row) throw new Error("Token not found");
          Object.assign(row, args.data);
          return applySelect(row, args.select);
        },
      ),
    },
  };

  return {
    mockStore: store,
    mockDb: db,
    requireAuthSpy: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({
  db: mockDb,
}));

vi.mock("@/lib/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
  requireAuthSpy.mockImplementation(actual.requireAuth);
  return {
    ...actual,
    requireAuth: requireAuthSpy,
  };
});

describe("api-tokens service & routes", () => {
  const origEnv = { ...process.env };

  beforeEach(async () => {
    vi.clearAllMocks();
    mockStore.length = 0;
    process.env = { ...origEnv };
    process.env.SESSION_SECRET = "test-session-secret-32-bytes-minimum";
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
    const actualAuth = await vi.importActual<typeof import("@/lib/auth")>("@/lib/auth");
    requireAuthSpy.mockImplementation(actualAuth.requireAuth);
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  async function buildSessionCookieHeader(twoFactorVerified = true): Promise<string> {
    const { createSession } = await import("@/lib/auth");
    const sessionToken = createSession("user-1", "owner@lifeos.local", twoFactorVerified);
    return `lifeos-session=${sessionToken}`;
  }

  it("generates los_-prefixed tokens whose SHA-256 hex hash matches auth.ts requireAuth", async () => {
    const { generateApiToken, createApiToken } = await import("@/lib/services/api-tokens");
    const { requireAuth } = await import("@/lib/auth");

    const generated = generateApiToken();
    expect(generated.rawToken).toMatch(/^los_[A-Za-z0-9_-]+$/);
    const expectedHash = crypto.createHash("sha256").update(generated.rawToken).digest("hex");
    expect(generated.tokenHash).toBe(expectedHash);

    const { token, rawToken } = await createApiToken("Claude MCP");
    expect(rawToken).toMatch(/^los_/);
    expect("tokenHash" in token).toBe(false);

    // Stored hash must match SHA-256 hex digest of rawToken
    const stored = mockStore.find((t) => t.id === token.id);
    expect(stored).toBeDefined();
    expect(stored?.tokenHash).toBe(crypto.createHash("sha256").update(rawToken).digest("hex"));

    // auth.ts requireAuth({ allowApiToken: true }) accepts the generated rawToken
    const bearerReq = new Request("http://localhost/api/items", {
      headers: { authorization: `Bearer ${rawToken}` },
    });
    const authCtx = await requireAuth(bearerReq, { allowApiToken: true });
    expect(authCtx).toEqual({
      userId: "api-token",
      tokenId: token.id,
      twoFactorVerified: true,
      via: "api-token",
      scope: "full",
    });
  });

  it("enforces session-only auth ({ allowApiToken: false }) and returns 401 for unauthenticated or bearer-only requests", async () => {
    const { createApiToken } = await import("@/lib/services/api-tokens");
    const { GET, POST } = await import("@/routes/api/tokens/index");
    const { DELETE } = await import("@/routes/api/tokens/$id");

    const { token, rawToken } = await createApiToken("OpenBot");

    // Unauthenticated requests -> 401
    const unauthGet = new Request("http://localhost/api/tokens");
    const unauthGetRes = await GET(unauthGet);
    expect(unauthGetRes.status).toBe(401);
    expect(requireAuthSpy).toHaveBeenLastCalledWith(unauthGet, { allowApiToken: false });

    const unauthPost = new Request("http://localhost/api/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Test" }),
    });
    const unauthPostRes = await POST(unauthPost);
    expect(unauthPostRes.status).toBe(401);
    expect(requireAuthSpy).toHaveBeenLastCalledWith(unauthPost, { allowApiToken: false });

    const unauthDelete = new Request(`http://localhost/api/tokens/${token.id}`, {
      method: "DELETE",
    });
    const unauthDeleteRes = await DELETE(unauthDelete, {
      params: Promise.resolve({ id: token.id }),
    });
    expect(unauthDeleteRes.status).toBe(401);
    expect(requireAuthSpy).toHaveBeenLastCalledWith(unauthDelete, { allowApiToken: false });

    // Valid Bearer API token must ALSO be rejected with 401 on /api/tokens*
    const bearerHeaders = { authorization: `Bearer ${rawToken}` };

    const bearerGetRes = await GET(
      new Request("http://localhost/api/tokens", { headers: bearerHeaders }),
    );
    expect(bearerGetRes.status).toBe(401);

    const bearerPostRes = await POST(
      new Request("http://localhost/api/tokens", {
        method: "POST",
        headers: { ...bearerHeaders, "content-type": "application/json" },
        body: JSON.stringify({ name: "Escalated Token" }),
      }),
    );
    expect(bearerPostRes.status).toBe(401);

    const bearerDeleteRes = await DELETE(
      new Request(`http://localhost/api/tokens/${token.id}`, {
        method: "DELETE",
        headers: bearerHeaders,
      }),
      { params: Promise.resolve({ id: token.id }) },
    );
    expect(bearerDeleteRes.status).toBe(401);
  });

  it("POST /api/tokens validates name, returns 201 { token, rawToken }, and GET /api/tokens never exposes tokenHash", async () => {
    const { GET, POST } = await import("@/routes/api/tokens/index");
    const cookie = await buildSessionCookieHeader(true);

    // Invalid inputs -> 400
    for (const payload of [{}, { name: "" }, { name: "   " }, { name: "a".repeat(81) }]) {
      const badRes = await POST(
        new Request("http://localhost/api/tokens", {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
      expect(badRes.status).toBe(400);
    }

    // Malformed JSON -> 400
    const malformedRes = await POST(
      new Request("http://localhost/api/tokens", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{bad-json",
      }),
    );
    expect(malformedRes.status).toBe(400);

    // Valid POST -> 201 { token, rawToken }
    const createRes = await POST(
      new Request("http://localhost/api/tokens", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ name: "  My CLI Token  " }),
      }),
    );
    expect(createRes.status).toBe(201);
    const createdJson = await createRes.json();
    expect(createdJson.rawToken).toMatch(/^los_/);
    expect(createdJson.token).toMatchObject({
      id: expect.any(String),
      name: "My CLI Token",
      lastUsedAt: null,
      revokedAt: null,
    });
    expect(createdJson.token.tokenHash).toBeUndefined();
    expect(createdJson.token.scope).toBe("full");
    expect(Object.keys(createdJson.token).sort()).toEqual([
      "createdAt",
      "id",
      "lastUsedAt",
      "name",
      "revokedAt",
      "scope",
    ]);

    // GET /api/tokens -> 200 { tokens } without tokenHash
    const listRes = await GET(
      new Request("http://localhost/api/tokens", {
        headers: { cookie },
      }),
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.tokens).toHaveLength(1);
    expect(listJson.tokens[0].id).toBe(createdJson.token.id);
    expect(listJson.tokens[0].name).toBe("My CLI Token");
    expect(listJson.tokens[0].tokenHash).toBeUndefined();
    expect(Object.keys(listJson.tokens[0]).sort()).toEqual([
      "createdAt",
      "id",
      "lastUsedAt",
      "name",
      "revokedAt",
      "scope",
    ]);
  });

  it("POST /api/tokens stores the requested scope and rejects an invalid one", async () => {
    const { GET, POST } = await import("@/routes/api/tokens/index");
    const cookie = await buildSessionCookieHeader(true);
    const post = (body: unknown) =>
      POST(
        new Request("http://localhost/api/tokens", {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    expect((await post({ name: "Bad", scope: "admin" })).status).toBe(400);

    const readRes = await post({ name: "Reader", scope: "read" });
    expect(readRes.status).toBe(201);
    expect((await readRes.json()).token.scope).toBe("read");
    expect(mockDb.apiToken.create).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ scope: "read" }) }),
    );

    const listJson = await (
      await GET(new Request("http://localhost/api/tokens", { headers: { cookie } }))
    ).json();
    expect(listJson.tokens.map((t: { scope: string }) => t.scope)).toEqual(["read"]);
  });

  it("DELETE /api/tokens/[id] returns 404 when missing and 200 { token } when revoked", async () => {
    const { createApiToken } = await import("@/lib/services/api-tokens");
    const { requireAuth } = await import("@/lib/auth");
    const { DELETE } = await import("@/routes/api/tokens/$id");
    const cookie = await buildSessionCookieHeader(true);

    // Missing ID -> 404
    const missingRes = await DELETE(
      new Request("http://localhost/api/tokens/nonexistent", {
        method: "DELETE",
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: "nonexistent" }) },
    );
    expect(missingRes.status).toBe(404);

    // Existing token -> 200 { token } with revokedAt set and no tokenHash
    const { token, rawToken } = await createApiToken("Temp Agent");
    const revokeRes = await DELETE(
      new Request(`http://localhost/api/tokens/${token.id}`, {
        method: "DELETE",
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: token.id }) },
    );
    expect(revokeRes.status).toBe(200);
    const revokeJson = await revokeRes.json();
    expect(revokeJson.token.id).toBe(token.id);
    expect(revokeJson.token.revokedAt).toBeTruthy();
    expect(revokeJson.token.tokenHash).toBeUndefined();

    // Idempotent second DELETE returns existing revoked summary without another update
    const updateCallsBefore = mockDb.apiToken.update.mock.calls.length;
    const secondRevokeRes = await DELETE(
      new Request(`http://localhost/api/tokens/${token.id}`, {
        method: "DELETE",
        headers: { cookie },
      }),
      { params: Promise.resolve({ id: token.id }) },
    );
    expect(secondRevokeRes.status).toBe(200);
    expect(mockDb.apiToken.update.mock.calls.length).toBe(updateCallsBefore);

    // Revoked token is rejected by requireAuth({ allowApiToken: true })
    const bearerReq = new Request("http://localhost/api/items", {
      headers: { authorization: `Bearer ${rawToken}` },
    });
    expect(await requireAuth(bearerReq, { allowApiToken: true })).toBeNull();
  });
});
