"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatDayMonth, ObligationChips } from "./obligation-chip";
import {
  useApplyCleanSlate,
  useCleanSlate,
  useDismissCleanSlate,
  useUndoCleanSlate,
} from "@/lib/hooks";
import { getErrorMessage } from "@/lib/api";
import { notify } from "@/lib/toast";

type CleanSlatePhase = "idle" | "preview" | "done";

export function CleanSlateCard() {
  const { data } = useCleanSlate();
  const apply = useApplyCleanSlate();
  const undo = useUndoCleanSlate();
  const dismiss = useDismissCleanSlate();
  const [phase, setPhase] = useState<CleanSlatePhase>("idle");

  if (phase === "idle" && !data?.offer) {
    return null;
  }

  async function handleDismiss() {
    try {
      await dismiss.mutateAsync();
      setPhase("idle");
    } catch (e) {
      notify.error(getErrorMessage(e, "Không thể tạm ẩn gợi ý dọn nhẹ"));
    }
  }

  async function handleApply() {
    if (!data) return;
    try {
      const res = await apply.mutateAsync({
        snooze: data.snooze.map((item) => item.id),
        clearDate: data.clearDate.map((item) => item.id),
        expireActions: data.expireActions.map((action) => action.id),
      });
      if (res.applied) {
        setPhase("done");
      } else {
        setPhase("idle");
        notify.info("Không còn việc nào cần dọn nhẹ");
      }
    } catch (e) {
      notify.error(getErrorMessage(e, "Không thể áp dụng dọn nhẹ"));
    }
  }

  async function handleUndo() {
    try {
      await undo.mutateAsync();
      setPhase("idle");
      notify.success("Đã hoàn tác dọn nhẹ");
    } catch (e) {
      notify.error(getErrorMessage(e, "Không thể hoàn tác dọn nhẹ"));
    }
  }

  if (phase === "done") {
    return (
      <section
        aria-label="Dọn nhẹ hoàn tất"
        className="rounded-[10px] border border-border bg-card p-6"
      >
        <p className="text-xs font-medium text-muted-foreground">Dọn nhẹ · xong</p>
        <h3 className="mt-2.5 text-xl font-semibold leading-snug">
          Xong rồi. Việc của bạn vẫn an toàn.
        </h3>
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
          Mình đã cất vài việc mềm và bỏ ngày cũ. Hạn thật và lời hứa vẫn nằm đúng chỗ.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={undo.isPending}
            onClick={() => void handleUndo()}
          >
            {undo.isPending ? "Đang hoàn tác…" : "Hoàn tác"}
          </Button>
          <Button type="button" className="min-h-11" onClick={() => setPhase("idle")}>
            Xong
          </Button>
        </div>
      </section>
    );
  }

  if (phase === "preview" && data) {
    return (
      <section
        aria-label="Xem trước dọn nhẹ"
        className="rounded-[10px] border border-border bg-card p-6"
      >
        <h3 className="text-xl font-semibold leading-snug">Xem trước dọn nhẹ</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          Chỉ chạm vào áp dụng mới được đổi gì. Không xóa gì.
        </p>

        {data.snooze.length > 0 && (
          <div className="mt-5">
            <p className="text-sm font-medium">Sẽ cất lại · không chạm từ 14 ngày trở lên</p>
            <div className="mt-1 divide-y divide-border">
              {data.snooze.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="text-foreground">{item.title}</span>
                  <span className="shrink-0 text-muted-foreground">
                    Không mở từ {formatDayMonth(item.updatedAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {data.clearDate.length > 0 && (
          <div className="mt-5">
            <p className="text-sm font-medium">Bỏ ngày cũ · việc mềm</p>
            <div className="mt-1 divide-y divide-border">
              {data.clearDate.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="text-foreground">{item.title}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {item.dueDate ? `Dự kiến ${formatDayMonth(item.dueDate)} → bỏ ngày` : "Bỏ ngày"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {data.expireActions.length > 0 && (
          <div className="mt-5">
            <p className="text-sm font-medium">Đề xuất AI sẽ hết hạn</p>
            <div className="mt-1 divide-y divide-border">
              {data.expireActions.map((action) => (
                <div
                  key={action.id}
                  className="flex items-center justify-between gap-4 py-2.5 text-sm"
                >
                  <span className="text-foreground">{action.summary}</span>
                  <span className="shrink-0 text-muted-foreground">Hết hạn khi áp dụng</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5 rounded-[10px] bg-muted p-4">
          <p className="text-sm font-medium">Giữ nguyên · không chạm tới</p>
          <div className="mt-3 space-y-2.5">
            {data.keep.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span className="text-foreground">{item.title}</span>
                <ObligationChips
                  dueDate={item.dueDate}
                  hardDeadline={item.hardDeadline}
                  promisedTo={item.promisedTo}
                />
              </div>
            ))}
            <p className="text-sm text-muted-foreground">
              Hạn thật và lời hứa không bao giờ bị cất lại.
            </p>
          </div>
        </div>

        <div className="mt-7 flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 text-muted-foreground"
            disabled={apply.isPending}
            onClick={() => setPhase("idle")}
          >
            Hủy
          </Button>
          <Button
            type="button"
            className="min-h-11"
            disabled={apply.isPending}
            onClick={() => void handleApply()}
          >
            {apply.isPending ? "Đang áp dụng…" : "Áp dụng dọn nhẹ"}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Dọn nhẹ" className="rounded-[10px] border border-border bg-card p-6">
      <p className="text-xs font-medium text-muted-foreground">Dọn nhẹ · khi bạn quay lại</p>
      <h3 className="mt-2.5 text-xl font-semibold leading-snug">Chào bạn quay lại.</h3>
      <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
        Mấy ngày qua mình giữ mọi thứ nằm yên rồi. Mình có thể dọn nhẹ để việc hôm nay rõ hơn. Không
        xóa gì, và hạn thật hay lời hứa không bị đụng tới.
      </p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 text-muted-foreground"
          disabled={dismiss.isPending}
          onClick={() => void handleDismiss()}
        >
          Để sau
        </Button>
        <Button type="button" className="min-h-11" onClick={() => setPhase("preview")}>
          Xem trước
        </Button>
      </div>
    </section>
  );
}
