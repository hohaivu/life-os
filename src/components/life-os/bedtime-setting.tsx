"use client";

import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { usePreferences, useUpdatePreferences } from "@/lib/hooks";
import { notify } from "@/lib/toast";

const DEFAULT_BEDTIME = "23:00";

export function BedtimeSetting() {
  const { data: prefs } = usePreferences();
  const updatePreferences = useUpdatePreferences();
  const bedtime = prefs?.bedtime ?? null;

  function saveBedtime(next: string | null) {
    updatePreferences.mutate(
      { bedtime: next },
      { onError: () => notify.error("Không thể lưu giờ đi ngủ") },
    );
  }

  return (
    <div className="border-b border-border">
      <div className="flex items-center justify-between gap-4 py-4">
        <div className="flex min-w-0 flex-col gap-1">
          <label
            htmlFor="bedtime-enabled"
            className="cursor-pointer text-sm font-medium text-foreground"
          >
            Giờ đi ngủ
          </label>
          <span className="text-xs leading-[1.5] text-muted-foreground">
            Trợ lý nhẹ nhàng hơn vào buổi tối để bảo vệ giấc ngủ.
          </span>
        </div>
        <Switch
          id="bedtime-enabled"
          checked={bedtime !== null}
          disabled={!prefs}
          onCheckedChange={(checked) => saveBedtime(checked ? DEFAULT_BEDTIME : null)}
          aria-label="Giờ đi ngủ"
        />
      </div>
      <div className="pb-4">
        <label
          htmlFor="bedtime-time"
          className="flex w-fit min-w-[120px] flex-col gap-1 rounded-md border border-border bg-background px-4 py-2 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
        >
          <span className="text-xs text-muted-foreground">Đi ngủ lúc</span>
          <Input
            id="bedtime-time"
            type="time"
            value={bedtime ?? DEFAULT_BEDTIME}
            disabled={bedtime === null}
            onChange={(e) => e.target.value && saveBedtime(e.target.value)}
            className="h-auto w-auto border-0 bg-transparent p-0 text-base font-semibold text-foreground shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
          />
        </label>
      </div>
    </div>
  );
}
