// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { JournalEditorView } from "../views/journal-editor-view";

vi.mock("@/lib/hooks", () => {
  const mutation = () => ({ mutateAsync: vi.fn(), isPending: false });
  return {
    useItem: () => ({ data: undefined, isLoading: false }),
    useCreateItem: mutation,
    useUpdateItem: mutation,
    useDeleteItem: mutation,
    useDomains: () => ({ data: { domains: [] } }),
  };
});

// MDXEditor does not run in jsdom; a textarea keeps the value/onChange contract.
vi.mock("../rich-text-editor", () => ({
  RichTextEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="content" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

describe("JournalEditorView", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("shows neutral writing stats and no daily word goal", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    render(<JournalEditorView />);

    fireEvent.change(screen.getByLabelText("content"), {
      target: { value: "One two three. Four five!\n\nSix seven." },
    });

    expect(screen.getByText("7 words")).toBeTruthy();
    expect(screen.getByText("3 sentences")).toBeTruthy();
    expect(screen.getByText("2 paragraphs")).toBeTruthy();
    expect(screen.queryByText(/goal/i)).toBeNull();
    expect(screen.queryByText(/7\/\d+/)).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(getItem).not.toHaveBeenCalledWith("lifeos-daily-writing-goal");
  });
});
