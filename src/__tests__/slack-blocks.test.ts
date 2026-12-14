import { describe, expect, it } from "vite-plus/test";
import { buildMorningBriefingBlocks, type SlackBlock } from "@/lib/slack/blocks";

function actionIds(blocks: SlackBlock[]): string[][] {
  return blocks
    .filter((b): b is Extract<SlackBlock, { type: "actions" }> => b.type === "actions")
    .map((b) => b.elements.map((e) => ("action_id" in e ? String(e.action_id) : "")));
}

const base = { dateLabel: "Thứ Hai", overdueTasks: [], habits: [], appBaseUrl: "https://x.test" };

describe("buildMorningBriefingBlocks buttons", () => {
  it("adds unstick_me to the first task and a separate energy pick", () => {
    const ids = actionIds(
      buildMorningBriefingBlocks({
        ...base,
        tasks: [
          { id: "t1", title: "Viết báo cáo" },
          { id: "t2", title: "Gọi điện" },
        ],
      }),
    );
    expect(ids).toContainEqual(["task_done:t1", "task_slip:t1", "unstick_me:t1"]);
    expect(ids).toContainEqual(["energy_pick:1", "energy_pick:2", "energy_pick:3"]);
    const flat = ids.flat();
    expect(new Set(flat).size).toBe(flat.length);
  });

  it("keeps the energy pick but no unstick_me when there are no tasks", () => {
    const flat = actionIds(buildMorningBriefingBlocks({ ...base, tasks: [] })).flat();
    expect(flat).toEqual(["energy_pick:1", "energy_pick:2", "energy_pick:3"]);
  });
});
