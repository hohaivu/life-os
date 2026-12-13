"use client";

import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/dates";
import { useNextTask } from "@/lib/hooks";
import { useLifeOS } from "@/store/life-os";
import { ObligationChips } from "./obligation-chip";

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
  return `${weekday}, ${fmtDate(date, "dd/MM")}`;
}

export function NextTaskCard() {
  const { data, isLoading, isError, isFetching, refetch } = useNextTask();
  const { openItemDetail, openAiDrawerWithPrompt } = useLifeOS();
  const headerDate = formatVietnameseHeaderDate(new Date());
  const main = data?.main ?? null;
  const light = data?.light ?? null;
  const intensity = data?.intensity ?? "normal";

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
      ) : isError || !data ? (
        <div role="alert" className="rounded-[10px] border border-border bg-card px-6 py-5">
          <p className="text-sm leading-relaxed text-foreground">
            Không tải được gợi ý việc hôm nay.
          </p>
          <div className="mt-4">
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
        </div>
      ) : !main ? (
        <div className="rounded-[10px] border border-dashed border-border px-6 py-5">
          <p className="text-sm leading-relaxed text-muted-foreground">
            Hôm nay chưa có việc cam kết. Thả một việc vào đây khi bạn sẵn sàng.
          </p>
        </div>
      ) : (
        <div className={light ? "grid gap-5 md:grid-cols-[2fr_1fr]" : "grid gap-5"}>
          {/* Main task */}
          <div className="rounded-[10px] border border-border bg-card p-5 sm:p-6">
            <p className="text-xs font-medium text-muted-foreground">Việc chính</p>
            <button
              type="button"
              onClick={() => openItemDetail(main.id)}
              className="mt-2.5 block text-left text-xl font-semibold leading-snug text-foreground hover:underline"
            >
              {main.title}
            </button>
            <ObligationChips
              dueDate={main.dueDate}
              hardDeadline={main.hardDeadline}
              promisedTo={main.promisedTo}
              className="mt-3"
            />
            {(main.durationMinutes || intensity === "light") && (
              <p className="mt-3 text-sm text-muted-foreground">
                {main.durationMinutes
                  ? `Khoảng ${main.durationMinutes} phút${intensity === "light" ? " · nhịp nhẹ" : ""}`
                  : "Nhịp nhẹ hôm nay"}
              </p>
            )}
            <div className="mt-6">
              <Button
                type="button"
                className="min-h-11"
                onClick={() =>
                  openAiDrawerWithPrompt(`Giúp mình bắt đầu việc "${main.title}" bằng unstickMe`)
                }
              >
                Bắt đầu cùng AI
              </Button>
            </div>
          </div>

          {/* Optional light alternative */}
          {light && (
            <div className="rounded-[10px] border border-border bg-card p-5 sm:p-6">
              <p className="text-xs font-medium text-muted-foreground">Nếu hôm nay hơi đuối</p>
              <button
                type="button"
                onClick={() => openItemDetail(light.id)}
                className="mt-2.5 block text-left text-base font-semibold leading-snug text-foreground hover:underline"
              >
                {light.title}
              </button>
              <ObligationChips
                dueDate={light.dueDate}
                hardDeadline={light.hardDeadline}
                promisedTo={light.promisedTo}
                className="mt-3"
              />
              {light.durationMinutes && (
                <p className="mt-3 text-sm text-muted-foreground">
                  {light.durationMinutes} phút · nhẹ
                </p>
              )}
              <div className="mt-5">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => openItemDetail(light.id)}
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
