import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { fake } = vi.hoisted(() => ({ fake: { current: null as unknown } }));

vi.mock("@/lib/db", () => ({
  db: {
    get userMemory() {
      return (fake.current as ReturnType<typeof createUserMemoryFake>).userMemory;
    },
    // A valid, unrevoked API token: the routes must still refuse it.
    apiToken: {
      findFirst: vi.fn(async () => ({ id: "tok-1", revokedAt: null })),
      update: vi.fn(async () => ({})),
    },
  },
}));

import { createSession } from "@/lib/auth";
import { observeMemory } from "@/lib/services/user-memory";
import { GET, POST } from "@/routes/api/memories/index";
import { DELETE, PATCH } from "@/routes/api/memories/$id";
import { createUserMemoryFake } from "./helpers/user-memory-fake-db";

let store: ReturnType<typeof createUserMemoryFake>;
const origEnv = { ...process.env };

function req(method: string, opts: { body?: unknown; headers?: Record<string, string> } = {}) {
  const cookie = `lifeos-session=${createSession("user-1", "owner@lifeos.local", true)}`;
  return new Request("http://localhost/api/memories", {
    method,
    headers: { cookie, ...opts.headers },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

const params = (id: string) => ({ params: { id } });

beforeEach(() => {
  store = createUserMemoryFake();
  fake.current = store;
  process.env.SESSION_SECRET = "test-session-secret-32-bytes-minimum";
});

afterEach(() => {
  process.env = { ...origEnv };
});

describe("/api/memories", () => {
  it("rejects unauthenticated and bearer-token requests with 401", async () => {
    const bearer = { authorization: "Bearer los_valid" };
    const noAuth = (method: string, body?: unknown) =>
      new Request("http://localhost/api/memories", {
        method,
        headers: bearer,
        body: body === undefined ? undefined : JSON.stringify(body),
      });

    expect((await GET(noAuth("GET"))).status).toBe(401);
    expect((await POST(noAuth("POST", { key: "k", category: "c", value: "v" }))).status).toBe(401);
    expect((await PATCH(noAuth("PATCH", { value: "v" }), params("x"))).status).toBe(401);
    expect((await DELETE(noAuth("DELETE"), params("x"))).status).toBe(401);
    expect(store.rows).toHaveLength(0);
  });

  it("GET lists DTOs with inUse and the address form default", async () => {
    await observeMemory({
      key: "slip:too_big",
      category: "slip_pattern",
      value: "Big",
      source: "slip_event",
    });

    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { memories: Record<string, unknown>[]; addressForm: string };
    expect(body.addressForm).toBe("mình – bạn");
    expect(body.memories).toEqual([
      expect.objectContaining({
        key: "slip:too_big",
        source: "slip_event",
        evidenceCount: 1,
        inUse: false,
        expiresAt: expect.any(String),
        lastObservedAt: expect.any(String),
      }),
    ]);
  });

  it("POST creates an explicit memory; GET then returns it as the address form", async () => {
    const res = await POST(
      req("POST", { body: { key: "address_form", category: "preference", value: " tớ – cậu " } }),
    );
    expect(res.status).toBe(201);
    const { memory } = (await res.json()) as { memory: Record<string, unknown> };
    expect(memory).toMatchObject({
      value: "tớ – cậu",
      source: "explicit",
      expiresAt: null,
      inUse: true,
    });

    const list = (await (await GET(req("GET"))).json()) as { addressForm: string };
    expect(list.addressForm).toBe("tớ – cậu");
  });

  it("POST rejects an invalid body with 400", async () => {
    expect((await POST(req("POST", { body: { key: "", category: "c", value: "v" } }))).status).toBe(
      400,
    );
  });

  it("PATCH makes the row explicit and clears expiry; empty PATCH is 400", async () => {
    const row = await observeMemory({ key: "k", category: "c", value: "v", source: "inferred" });

    const res = await PATCH(req("PATCH", { body: { value: "edited" } }), params(row.id));
    expect(res.status).toBe(200);
    expect(store.rows[0]).toMatchObject({ value: "edited", source: "explicit", expiresAt: null });

    expect((await PATCH(req("PATCH", { body: {} }), params(row.id))).status).toBe(400);
  });

  it("PATCH and DELETE on an unknown id return 404", async () => {
    expect((await PATCH(req("PATCH", { body: { value: "x" } }), params("missing"))).status).toBe(
      404,
    );
    const del = await DELETE(req("DELETE"), params("missing"));
    expect(del.status).toBe(404);
    expect(await del.json()).not.toHaveProperty("deleted");
  });

  it("DELETE removes an existing row", async () => {
    const row = await observeMemory({ key: "k", category: "c", value: "v", source: "explicit" });
    const res = await DELETE(req("DELETE"), params(row.id));
    expect(await res.json()).toEqual({ deleted: true });
    expect(store.rows).toHaveLength(0);
  });
});
