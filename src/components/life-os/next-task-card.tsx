"use client";

import { Button } from "@/components/ui/button";
import { formatDayMonth, ObligationChips } from "./obligation-chip";
import { useNextTask } from "@/lib/hooks";
import { useLifeOS } from "@/store/life-os";

const VIETNAMESE_WEEKDAYS = [
  "Chủ nhật",
  "Thứ Hai",
  "Thứ Ba",
  "Thứ Tư",
  "Thứ Năm",
  "Thứ Sáu",
  "Thứ Bảy",
] as const;

function formatVietnameseHeaderDate(date: Date): string {
  const weekday = VIETNAMESE_WEEKDAYS[date.getDay()] ?? "";
  return `${weekday}, ${formatDayMonth(date)}`;
}

export function NextTaskCard() {
  const { data, isLoading } = useNextTask();
  const { openItemDetail, openAiDrawerWithPrompt } = useLifeOS();
  const headerDate = formatVietnameseHeaderDate(new Date());

  return (
    <section aria-label="Hôm nay" className="space-y-5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-2xl font-semibold leading-tight tracking-tight">Hôm nay</h2>
        <span className="text-sm text-muted-foreground">{headerDate}</span>
      </div>

      {isLoading ? (
        <div className="grid gap-5 md:grid-cols-[2fr_1fr]" aria-busy="true">
          <div className="skeleton h-44 rounded-[10px]" />
          <div className="skeleton h-44 rounded-[10px]" />
        </div>
      ) : !data?.main ? (
        <div className="rounded-[10px] border border-dashed border-border px-6 py-5">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Hôm nay chưa có việc cam kết. Thả một việc vào đây khi bạn sẵn sàng.
          </p>
        </div>
      ) : (
        <div className={data.light ? "grid gap-5 md:grid-cols-[2fr_1fr]" : "grid gap-5"}>
          {/* Main task */}
          <div className="rounded-[10px] border border-border bg-card p-5 sm:p-6">
            <p className="text-xs font-medium text-muted-foreground">Việc chính</p>
            <button
              type="button"
              onClick={() => openItemDetail(data.main!.id)}
              className="mt-2.5 block text-left text-xl font-semibold leading-snug text-foreground hover:underline"
            >
              {data.main.title}
            </button>
            <ObligationChips
              dueDate={data.main.dueDate}
              hardDeadline={data.main.hardDeadline}
              promisedTo={data.main.promisedTo}
              className="mt-3"
            />
            {(data.main.durationMinutes || data.intensity === "light") && (
              <p className="mt-3 text-sm text-muted-foreground">
                {data.main.durationMinutes
                  ? `Khoảng ${data.main.durationMinutes} phút${data.intensity === "light" ? " · nhịp nhẹ" : ""}`
                  : "Nhịp nhẹ hôm nay"}
              </p>
            )}
            <div className="mt-6">
              <Button
                type="button"
                className="min-h-11"
                onClick={() =>
                  openAiDrawerWithPrompt(
                    `Giúp mình bắt đầu việc "${data.main!.title}" bằng unstickMe`,
                  )
                }
              >
                Bắt đầu cùng AI
              </Button>
            </div>
          </div>

          {/* Optional light alternative */}
          {data.light && (
            <div className="rounded-[10px] border border-border bg-card p-5 sm:p-6">
              <p className="text-xs font-medium text-muted-foreground">Nếu hôm nay hơi đuối</p>
              <button
                type="button"
                onClick={() => openItemDetail(data.light!.id)}
                className="mt-2.5 block text-left text-base font-semibold leading-snug text-foreground hover:underline"
              >
                {data.light.title}
              </button>
              <ObligationChips
                dueDate={data.light.dueDate}
                hardDeadline={data.light.hardDeadline}
                promisedTo={data.light.promisedTo}
                className="mt-3"
              />
              {data.light.durationMinutes && (
                <p className="mt-3 text-sm text-muted-foreground">
                  {data.light.durationMinutes} phút · nhẹ
                </p>
              )}
              <div className="mt-5">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => openItemDetail(data.light!.id)}
                >
                  Chọn việc này
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
