// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MemoryDTO } from "@/types/life-os";
import { MemoryInspectorCard } from "../memory-inspector-card";

function mem(over: Partial<MemoryDTO>): MemoryDTO {
  return {
    id: "m1",
    key: "coffee",
    category: "preference",
    value: "Uống cà phê đen",
    source: "explicit",
    confidence: 1,
    evidenceCount: 1,
    lastObservedAt: "2026-06-14T00:00:00.000Z",
    expiresAt: null,
    createdAt: "2026-06-14T00:00:00.000Z",
    updatedAt: "2026-06-14T00:00:00.000Z",
    inUse: true,
    ...over,
  };
}

type Call = { method: string; url: string; body?: Record<string, unknown> };

function renderCard(
  initial: MemoryDTO[],
  opts: { failPatch?: boolean; failGet?: boolean; patchGate?: Promise<void> } = {},
) {
  let rows = [...initial];
  const calls: Call[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (method === "GET") {
      if (opts.failGet) return json({ error: "boom" }, 500);
      const address = rows.find((r) => r.key === "address_form");
      return json({ memories: rows, addressForm: address?.value ?? "mình – bạn" });
    }
    if (method === "POST") {
      const created = mem({ id: `new-${rows.length}`, ...body });
      rows = [created, ...rows];
      return json({ memory: created }, 201);
    }
    const id = decodeURIComponent(url.split("/").pop() ?? "");
    if (method === "PATCH") {
      if (opts.failPatch) return json({ error: "Server down" }, 500);
      await opts.patchGate;
      rows = rows.map((r) =>
        r.id === id ? { ...r, ...body, source: "explicit", expiresAt: null, inUse: true } : r,
      );
      return json({ memory: rows.find((r) => r.id === id) });
    }
    rows = rows.filter((r) => r.id !== id);
    return json({ deleted: true });
  });

  vi.stubGlobal("fetch", fetchMock);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryInspectorCard />
    </QueryClientProvider>,
  );
  const writes = () => calls.filter((c) => c.method !== "GET");
  return { writes };
}

describe("MemoryInspectorCard", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders every row except address_form once, with source groups and status", async () => {
    renderCard([
      mem({ id: "a", key: "address_form", value: "tớ – cậu" }),
      mem({ id: "b" }),
      mem({
        id: "c",
        key: "monday",
        category: "habit",
        value: "Hay học muộn vào thứ Hai",
        source: "inferred",
        evidenceCount: 2,
        expiresAt: "2027-03-12T00:00:00.000Z",
        inUse: false,
      }),
    ]);

    expect(await screen.findByText("Uống cà phê đen")).toBeTruthy();
    expect(screen.getAllByText("tớ – cậu")).toHaveLength(1);
    expect(screen.getByText("Bạn đã nói")).toBeTruthy();
    expect(screen.getByText("AI nhận ra")).toBeTruthy();
    expect(screen.queryByText("Mẫu khi trượt")).toBeNull();
    expect(screen.getByText("Thói quen · đã thấy 2 lần · hết hạn 12/03")).toBeTruthy();
    expect(screen.getByText("Chưa dùng — cần thêm quan sát")).toBeTruthy();
    expect(screen.getAllByText("AI đang dùng")).toHaveLength(1);
  });

  it("shows the default address form and empty state when there are no memories", async () => {
    renderCard([]);
    expect(await screen.findByText("mình – bạn")).toBeTruthy();
    expect(screen.getByText("Chưa có ghi nhớ nào. AI sẽ tự ghi khi có đủ quan sát.")).toBeTruthy();
  });

  it("shows the error state with retry when loading fails", async () => {
    renderCard([], { failGet: true });
    expect(await screen.findByText("Chưa tải được trí nhớ của AI.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeTruthy();
  });

  it("edits a row with PATCH and shows the server value as in use", async () => {
    const { writes } = renderCard([
      mem({ id: "x", source: "inferred", value: "Cũ", evidenceCount: 1, inUse: false }),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Sửa Cũ" }));
    fireEvent.change(screen.getByLabelText("Ghi nhớ"), { target: { value: "Mới" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));

    expect(await screen.findByText("Mới")).toBeTruthy();
    expect(writes()).toEqual([
      { method: "PATCH", url: "/api/memories/x", body: { value: "Mới", category: "preference" } },
    ]);
    expect(screen.getByText("Bạn đã nói")).toBeTruthy();
    expect(screen.getByText("AI đang dùng")).toBeTruthy();
  });

  it("saves a free-text category typed in the Loại field", async () => {
    const { writes } = renderCard([mem({ id: "x", value: "Cũ" })]);
    fireEvent.click(await screen.findByRole("button", { name: "Sửa Cũ" }));
    fireEvent.change(screen.getByLabelText("Loại"), { target: { value: " buổi sáng " } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));

    await waitFor(() =>
      expect(writes()).toEqual([
        { method: "PATCH", url: "/api/memories/x", body: { value: "Cũ", category: "buổi sáng" } },
      ]),
    );
  });

  it("a late save of one row keeps another row's open editor and draft", async () => {
    let release!: () => void;
    const patchGate = new Promise<void>((resolve) => (release = resolve));
    const { writes } = renderCard([mem({ id: "a", value: "A" }), mem({ id: "b", value: "B" })], {
      patchGate,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Sửa A" }));
    fireEvent.change(screen.getByLabelText("Ghi nhớ"), { target: { value: "A2" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(writes()).toHaveLength(1));

    fireEvent.click(screen.getByRole("button", { name: "Sửa B" }));
    fireEvent.change(screen.getByLabelText("Ghi nhớ"), { target: { value: "B draft" } });
    release();

    expect(await screen.findByText("A2")).toBeTruthy();
    expect((screen.getByLabelText("Ghi nhớ") as HTMLInputElement).value).toBe("B draft");
  });

  it("keeps the previous value visible when a PATCH fails", async () => {
    const { writes } = renderCard([mem({ id: "x", value: "Cũ" })], { failPatch: true });
    fireEvent.click(await screen.findByRole("button", { name: "Sửa Cũ" }));
    fireEvent.change(screen.getByLabelText("Ghi nhớ"), { target: { value: "Mới" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
    expect(await screen.findByText("Cũ")).toBeTruthy();
    expect(screen.queryByText("Mới")).toBeNull();
  });

  it("deletes only after the confirm is accepted", async () => {
    const { writes } = renderCard([mem({ id: "d", value: "Xóa tôi" })]);
    fireEvent.click(await screen.findByRole("button", { name: "Xóa Xóa tôi" }));
    fireEvent.click(await screen.findByRole("button", { name: "Hủy" }));
    expect(writes()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Xóa Xóa tôi" }));
    expect(await screen.findByText("Xóa ghi nhớ này?")).toBeTruthy();
    expect(writes()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Xóa" }));

    await waitFor(() =>
      expect(writes()).toEqual([{ method: "DELETE", url: "/api/memories/d", body: undefined }]),
    );
    expect(
      await screen.findByText("Chưa có ghi nhớ nào. AI sẽ tự ghi khi có đủ quan sát."),
    ).toBeTruthy();
  });

  it("creates address_form once with POST, then updates it with PATCH", async () => {
    const { writes } = renderCard([]);
    await screen.findByText("mình – bạn");
    fireEvent.click(screen.getByRole("button", { name: "Sửa" }));
    fireEvent.change(screen.getByLabelText("Cách xưng hô"), { target: { value: "tớ – cậu" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    expect(await screen.findByText("tớ – cậu")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Sửa" }));
    fireEvent.change(screen.getByLabelText("Cách xưng hô"), { target: { value: "em – anh" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    expect(await screen.findByText("em – anh")).toBeTruthy();

    expect(writes()).toEqual([
      {
        method: "POST",
        url: "/api/memories",
        body: { key: "address_form", category: "preference", value: "tớ – cậu" },
      },
      { method: "PATCH", url: "/api/memories/new-0", body: { value: "em – anh" } },
    ]);
    // address_form never appears as a list row.
    expect(screen.getByText("Chưa có ghi nhớ nào. AI sẽ tự ghi khi có đủ quan sát.")).toBeTruthy();
  });
});
