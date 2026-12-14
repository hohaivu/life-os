// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FocusView } from "../focus-view";

const focusTodayMock =
  vi.fn<() => { data?: { sessions: number; minutes: number }; isError: boolean }>();
const refetch = vi.fn();

vi.mock("@/lib/hooks", () => ({
  useFocusToday: () => ({ ...focusTodayMock(), refetch }),
  useItems: () => ({ data: { items: [] }, isLoading: false }),
}));

describe("FocusView Today totals", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it("shows a server-confirmed zero as 0 with no Retry", () => {
    focusTodayMock.mockReturnValue({ data: { sessions: 0, minutes: 0 }, isError: false });
    render(<FocusView />);
    expect(screen.getAllByText("0")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("shows unknown totals, not zero, and a Retry when the totals fail to load", () => {
    focusTodayMock.mockReturnValue({ data: undefined, isError: true });
    render(<FocusView />);
    expect(screen.queryByText("0")).toBeNull();
    expect(screen.getAllByText("–")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
