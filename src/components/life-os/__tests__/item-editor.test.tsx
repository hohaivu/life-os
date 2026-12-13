// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useLifeOS } from "@/store/life-os";
import { ItemEditor } from "../item-editor";

const createMutateAsync = vi.fn().mockResolvedValue({ id: "created-1" });
const updateMutateAsync = vi.fn().mockResolvedValue({ id: "updated-1" });

vi.mock("@/lib/hooks", () => ({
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
});
