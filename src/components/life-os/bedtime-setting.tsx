"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { usePreferences, useUpdatePreferences } from "@/lib/hooks";
import { notify } from "@/lib/toast";

const DEFAULT_BEDTIME = "23:00";

export function BedtimeSetting() {
  const { data: prefs, isError, isFetching, refetch } = usePreferences();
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
      {isError && !prefs ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 pb-4">
          <p className="text-sm text-foreground">Không tải được giờ đi ngủ.</p>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            {isFetching ? "Đang thử lại…" : "Thử lại"}
          </Button>
        </div>
      ) : (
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
      )}
    </div>
  );
}
