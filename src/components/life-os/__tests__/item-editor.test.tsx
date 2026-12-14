// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLifeOS } from "@/store/life-os";
import { ItemEditor } from "../item-editor";

const createMutateAsync = vi.fn().mockResolvedValue({ id: "created-1" });
const updateMutateAsync = vi.fn().mockResolvedValue({ id: "updated-1" });

vi.mock("@/lib/hooks", async (importOriginal) => ({
  recordUsage: (await importOriginal<typeof import("@/lib/hooks")>()).recordUsage,
  useCreateItem: () => ({ mutateAsync: createMutateAsync, isPending: false }),
  useUpdateItem: () => ({ mutateAsync: updateMutateAsync, isPending: false }),
  useProjects: () => ({ data: { projects: [] } }),
  useDomains: () => ({ data: { domains: [] } }),
  useTags: () => ({ data: { tags: [] } }),
}));

vi.mock("@/lib/toast", () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe("ItemEditor commitment & obligation fields", () => {
  beforeEach(() => {
    createMutateAsync.mockClear();
    updateMutateAsync.mockClear();
  });

  afterEach(() => {
    cleanup();
    useLifeOS.setState({ itemEditorOpen: false, itemEditorSeed: null });
  });

  it("hides obligation fields on idea/want items and clears them on save", async () => {
    useLifeOS.setState({
      itemEditorOpen: true,
      itemEditorSeed: {
        type: "task",
        title: "Gọi bác sĩ Lan đặt lịch khám",
        commitment: "commit",
        hardDeadline: true,
        promisedTo: "Lan",
      },
    });

    render(<ItemEditor />);

    expect(screen.getByLabelText("Hạn thật")).toBeTruthy();
    expect(screen.getByLabelText("Hứa với")).toBeTruthy();

    // Switch to Ý tưởng
    fireEvent.click(screen.getByRole("radio", { name: "Ý tưởng" }));
    expect(screen.queryByLabelText("Hạn thật")).toBeNull();
    expect(screen.queryByLabelText("Hứa với")).toBeNull();
    expect(screen.getByText(/Ý tưởng không có hạn hay lời hứa/i)).toBeTruthy();

    // Switch to Muốn làm — obligation fields stay hidden
    fireEvent.click(screen.getByRole("radio", { name: "Muốn làm" }));
    expect(screen.queryByLabelText("Hạn thật")).toBeNull();
    expect(screen.queryByLabelText("Hứa với")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => {
      expect(createMutateAsync).toHaveBeenCalledTimes(1);
    });
    const payload = createMutateAsync.mock.calls[0][0] as {
      commitment: string;
      hardDeadline: boolean;
      promisedTo: string | null;
    };
    expect(payload.commitment).toBe("want");
    expect(payload.hardDeadline).toBe(false);
    expect(payload.promisedTo).toBeNull();
  });

  it("shows obligation fields on commit/scheduled and submits them in update payload", async () => {
    useLifeOS.setState({
      itemEditorOpen: true,
      itemEditorSeed: {
        id: "item-1",
        type: "task",
        title: "Gọi bác sĩ Lan",
        commitment: "idea",
        hardDeadline: false,
        promisedTo: null,
      },
    });

    render(<ItemEditor />);

    expect(screen.queryByLabelText("Hạn thật")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Đã xếp lịch" }));

    const dateInput = screen.getByLabelText("Ngày") as HTMLInputElement;
    const promisedInput = screen.getByLabelText("Hứa với") as HTMLInputElement;
    const hardSwitch = screen.getByRole("switch", { name: "Hạn thật" });

    fireEvent.change(dateInput, { target: { value: "2026-12-20" } });
    fireEvent.change(promisedInput, { target: { value: "Lan" } });
    fireEvent.click(hardSwitch);

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(updateMutateAsync).toHaveBeenCalledTimes(1);
    });
    const payload = updateMutateAsync.mock.calls[0][0] as {
      id: string;
      commitment: string;
      hardDeadline: boolean;
      promisedTo: string | null;
      dueDate?: string | null;
    };
    expect(payload.id).toBe("item-1");
    expect(payload.commitment).toBe("scheduled");
    expect(payload.hardDeadline).toBe(true);
    expect(payload.promisedTo).toBe("Lan");
    expect(typeof payload.dueDate).toBe("string");
  });

  it("preserves obligation draft when toggling to idea and back to commit", async () => {
    useLifeOS.setState({
      itemEditorOpen: true,
      itemEditorSeed: {
        id: "item-2",
        type: "task",
        title: "Gửi hợp đồng cho Minh",
        commitment: "commit",
        hardDeadline: true,
        promisedTo: "Minh",
      },
    });

    render(<ItemEditor />);

    fireEvent.click(screen.getByRole("radio", { name: "Ý tưởng" }));
    expect(screen.queryByLabelText("Hạn thật")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Cam kết" }));
    expect(screen.getByRole("switch", { name: "Hạn thật" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect((screen.getByLabelText("Hứa với") as HTMLInputElement).value).toBe("Minh");

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(updateMutateAsync).toHaveBeenCalledTimes(1);
    });
    const payload = updateMutateAsync.mock.calls[0][0] as {
      commitment: string;
      hardDeadline: boolean;
      promisedTo: string | null;
    };
    expect(payload.commitment).toBe("commit");
    expect(payload.hardDeadline).toBe(true);
    expect(payload.promisedTo).toBe("Minh");
  });

  it("uses roving tabindex and arrow keys for the Trạng thái radio group", () => {
    useLifeOS.setState({
      itemEditorOpen: true,
      itemEditorSeed: {
        type: "task",
        title: "Kiểm tra bàn phím",
        commitment: "commit",
      },
    });

    render(<ItemEditor />);

    const ideaRadio = screen.getByRole("radio", { name: "Ý tưởng" });
    const wantRadio = screen.getByRole("radio", { name: "Muốn làm" });
    const commitRadio = screen.getByRole("radio", { name: "Cam kết" });
    const scheduledRadio = screen.getByRole("radio", { name: "Đã xếp lịch" });

    expect(ideaRadio.tabIndex).toBe(-1);
    expect(wantRadio.tabIndex).toBe(-1);
    expect(commitRadio.tabIndex).toBe(0);
    expect(scheduledRadio.tabIndex).toBe(-1);

    commitRadio.focus();
    fireEvent.keyDown(commitRadio, { key: "ArrowRight" });
    expect(document.activeElement).toBe(scheduledRadio);
    expect(scheduledRadio.getAttribute("aria-checked")).toBe("true");
    expect(scheduledRadio.tabIndex).toBe(0);
    expect(commitRadio.tabIndex).toBe(-1);

    fireEvent.keyDown(scheduledRadio, { key: "ArrowRight" });
    expect(document.activeElement).toBe(ideaRadio);
    expect(ideaRadio.getAttribute("aria-checked")).toBe("true");

    fireEvent.keyDown(ideaRadio, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(scheduledRadio);
    expect(scheduledRadio.getAttribute("aria-checked")).toBe("true");
  });
});

describe("ItemEditor entry metrics", () => {
  const fetchMock = vi.fn(async () => new Response("{}"));
  const usageKinds = () =>
    fetchMock.mock.calls.map(
      (call) =>
        (
          JSON.parse((call as unknown as [string, RequestInit])[1].body as string) as {
            kind: string;
          }
        ).kind,
    );

  beforeEach(() => {
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useLifeOS.setState({ itemEditorOpen: false, itemEditorSeed: null });
  });

  it("records entry_abandoned when a new item with a title closes unsaved", () => {
    useLifeOS.setState({ itemEditorOpen: true, itemEditorSeed: { type: "task", title: "Draft" } });
    render(<ItemEditor />);
    act(() => useLifeOS.getState().closeItemEditor());
    expect(usageKinds()).toEqual(["entry_abandoned"]);
  });

  it("records entry_saved once for a created item and no entry event for an edit", async () => {
    useLifeOS.setState({ itemEditorOpen: true, itemEditorSeed: { type: "task", title: "New" } });
    render(<ItemEditor />);
    fireEvent.click(screen.getByRole("button", { name: /^Create/ }));
    await waitFor(() => expect(usageKinds()).toEqual(["entry_saved"]));

    act(() =>
      useLifeOS.setState({
        itemEditorOpen: true,
        itemEditorSeed: { id: "item-1", type: "task", title: "Existing" },
      }),
    );
    act(() => useLifeOS.getState().closeItemEditor());
    expect(usageKinds()).toEqual(["entry_saved"]);
  });
});
