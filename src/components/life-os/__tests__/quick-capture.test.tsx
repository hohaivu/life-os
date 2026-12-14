// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLifeOS } from "@/store/life-os";
import { QuickCapture } from "../quick-capture";

const captureMutateAsync = vi.fn().mockResolvedValue({ id: "idea-1" });
const createMutateAsync = vi.fn().mockResolvedValue({ id: "task-1" });

vi.mock("@/lib/hooks", async (importOriginal) => ({
  recordUsage: (await importOriginal<typeof import("@/lib/hooks")>()).recordUsage,
  useQuickCapture: () => ({ mutateAsync: captureMutateAsync, isPending: false }),
  useCreateItem: () => ({ mutateAsync: createMutateAsync, isPending: false }),
  useDomains: () => ({ data: { domains: [] } }),
  useProjects: () => ({ data: { projects: [] } }),
}));

vi.mock("@/lib/toast", () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

const fetchMock = vi.fn(async () => new Response("{}"));
const usageKinds = () =>
  fetchMock.mock.calls.map(
    (call) =>
      (JSON.parse((call as unknown as [string, RequestInit])[1].body as string) as { kind: string })
        .kind,
  );

describe("QuickCapture", () => {
  beforeEach(() => {
    captureMutateAsync.mockClear();
    createMutateAsync.mockClear();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    useLifeOS.setState({ quickCaptureOpen: true });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useLifeOS.setState({ quickCaptureOpen: false });
  });

  it("records entry_abandoned when closed with a draft and no save", () => {
    render(<QuickCapture />);
    fireEvent.change(screen.getByPlaceholderText(/Ghi một ý nghĩ/i), {
      target: { value: "half a thought" },
    });
    act(() => useLifeOS.setState({ quickCaptureOpen: false }));
    expect(usageKinds()).toEqual(["entry_abandoned"]);
  });

  it("records only entry_saved for an opening that saved, even when closed with a new draft", async () => {
    render(<QuickCapture />);
    const textarea = screen.getByPlaceholderText(/Ghi một ý nghĩ/i);
    fireEvent.change(textarea, { target: { value: "saved idea" } });
    fireEvent.keyDown(textarea, { key: "Enter", code: "Enter" });
    await waitFor(() => expect(usageKinds()).toEqual(["entry_saved"]));
    fireEvent.change(textarea, { target: { value: "second draft" } });
    act(() => useLifeOS.setState({ quickCaptureOpen: false }));
    expect(usageKinds()).toEqual(["entry_saved"]);
  });

  it("records nothing for an empty open and close, or a hand-off to the full editor", () => {
    render(<QuickCapture />);
    act(() => useLifeOS.setState({ quickCaptureOpen: false }));
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => useLifeOS.setState({ quickCaptureOpen: true }));
    fireEvent.change(screen.getByPlaceholderText(/Ghi một ý nghĩ/i), {
      target: { value: "needs more detail" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Chi tiết hơn →" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("saves Enter as commitment idea via /api/inbox and hides obligation fields until Cam kết… is clicked", async () => {
    render(<QuickCapture />);

    const textarea = screen.getByPlaceholderText(/Ghi một ý nghĩ/i);
    expect(screen.queryByLabelText("Hạn thật")).toBeNull();
    expect(screen.queryByLabelText("Hứa với")).toBeNull();

    fireEvent.change(textarea, { target: { value: "Nhớ gọi lại bác sĩ về lịch khám" } });
    fireEvent.keyDown(textarea, { key: "Enter", code: "Enter" });

    await waitFor(() => {
      expect(captureMutateAsync).toHaveBeenCalledWith({
        title: "Nhớ gọi lại bác sĩ về lịch khám",
        type: "idea",
        commitment: "idea",
        content: "",
        domainId: null,
        projectId: null,
      });
    });
    expect(createMutateAsync).not.toHaveBeenCalled();
  });

  it("reveals obligation fields on Cam kết… and submits commit fields via /api/items", async () => {
    render(<QuickCapture />);

    const textarea = screen.getByPlaceholderText(/Ghi một ý nghĩ/i);
    fireEvent.change(textarea, { target: { value: "Gọi bác sĩ Lan đặt lịch khám" } });

    fireEvent.click(screen.getByRole("button", { name: "Cam kết…" }));

    const dateInput = screen.getByLabelText("Ngày") as HTMLInputElement;
    const promisedInput = screen.getByLabelText("Hứa với") as HTMLInputElement;
    const hardSwitch = screen.getByRole("switch", { name: "Hạn thật" });

    fireEvent.change(dateInput, { target: { value: "2026-12-20" } });
    fireEvent.change(promisedInput, { target: { value: "Lan" } });
    fireEvent.click(hardSwitch);

    fireEvent.click(screen.getByRole("button", { name: "Lưu cam kết" }));

    await waitFor(() => {
      expect(createMutateAsync).toHaveBeenCalledTimes(1);
    });

    const payload = createMutateAsync.mock.calls[0][0] as {
      title: string;
      type: string;
      status: string;
      commitment: string;
      dueDate: string | null;
      hardDeadline: boolean;
      promisedTo: string | null;
    };
    expect(payload.title).toBe("Gọi bác sĩ Lan đặt lịch khám");
    expect(payload.type).toBe("task");
    expect(payload.status).toBe("active");
    expect(payload.commitment).toBe("commit");
    expect(payload.hardDeadline).toBe(true);
    expect(payload.promisedTo).toBe("Lan");
    expect(typeof payload.dueDate).toBe("string");
    expect(captureMutateAsync).not.toHaveBeenCalled();
  });
});
