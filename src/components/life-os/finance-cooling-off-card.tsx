"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/api";
import { formatCurrency, parseTxAmountInput } from "@/lib/currency";
import { useBuyCoolingOffItem, useUpdateItem } from "@/lib/hooks";
import { useLifeOS } from "@/store/life-os";
import { notify } from "@/lib/toast";
import type { ItemDTO } from "@/types/life-os";
import { FinanceCommitmentListState, type FinanceQueryState } from "./finance-commitment-shared";
import { SectionCard } from "./layout";

/** "HH:mm dd/MM" in the owner's timezone. */
export function formatCoolingOffUntil(iso: string, timeZone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return `${parts.hour}:${parts.minute} ${parts.day}/${parts.month}`;
}

/**
 * Active cooling-off Items: the only way back to a parked purchase. Hidden only after a
 * successful empty load; loading and failed loads show their state so the cart is never lost.
 */
export function FinanceCoolingOffCard({
  financeItems,
  displayCurrency,
  status,
  onRetry,
}: {
  financeItems: ItemDTO[];
  displayCurrency: string;
  status: FinanceQueryState;
  onRetry: () => void;
}) {
  const { timezone } = useLifeOS();
  const buyItem = useBuyCoolingOffItem();
  const updateItem = useUpdateItem();
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});

  const parked = financeItems.filter(
    (item) => item.status === "active" && item.metadata?.kind === "cooling_off",
  );
  if (status !== "ready") {
    return (
      <SectionCard title="Giỏ hạ nhiệt" icon="Clock">
        <FinanceCommitmentListState
          state={status}
          loadingLabel="Đang tải giỏ hạ nhiệt..."
          errorLabel="Không thể tải giỏ hạ nhiệt."
          emptyLabel=""
          onRetry={onRetry}
        />
      </SectionCard>
    );
  }
  if (parked.length === 0) return null;
  const busy = buyItem.isPending || updateItem.isPending;

  async function handleBuy(item: ItemDTO) {
    let amount: number | undefined;
    if (item.metadata?.amount == null) {
      const draft = amountDrafts[item.id];
      if (draft === undefined) {
        setAmountDrafts((prev) => ({ ...prev, [item.id]: "" }));
        return;
      }
      amount = parseTxAmountInput(draft, item.metadata?.currency || displayCurrency);
      if (!Number.isFinite(amount) || amount <= 0) {
        notify.error("Nhập số tiền hợp lệ");
        return;
      }
    }
    try {
      await buyItem.mutateAsync({
        itemId: item.id,
        amount,
        currency: displayCurrency as "VND" | "USD",
      });
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể ghi giao dịch"));
    }
  }

  async function handleDrop(item: ItemDTO) {
    try {
      await updateItem.mutateAsync({ id: item.id, status: "archived" });
    } catch (err) {
      notify.error(getErrorMessage(err, "Không thể bỏ món này"));
    }
  }

  const now = Date.now();
  return (
    <SectionCard title="Giỏ hạ nhiệt" icon="Clock">
      <div className="space-y-2">
        {parked.map((item) => {
          const meta = item.metadata ?? {};
          const until = meta.coolingOffUntil;
          const cooling = until ? new Date(until).getTime() > now : false;
          const draft = amountDrafts[item.id];
          return (
            <div
              key={item.id}
              className="space-y-2 rounded-xl border border-border/50 bg-background/50 p-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{item.title}</p>
                  {meta.reason && (
                    <p className="text-[10px] text-muted-foreground">{meta.reason}</p>
                  )}
                  {cooling && until && (
                    <p className="text-[10px] text-muted-foreground">
                      Cất đến {formatCoolingOffUntil(until, timezone)}
                    </p>
                  )}
                </div>
                {meta.amount != null && (
                  <p className="font-semibold tabular-nums">
                    {formatCurrency(meta.amount, meta.currency || displayCurrency)}
                  </p>
                )}
              </div>
              <div className="flex items-center justify-end gap-1.5">
                {draft !== undefined && (
                  <Input
                    autoFocus
                    value={draft}
                    onChange={(e) =>
                      setAmountDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    placeholder="Số tiền"
                    aria-label={`Số tiền cho ${item.title}`}
                    className="h-7 w-28 text-xs"
                  />
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void handleBuy(item)}
                  className="h-7 px-2 text-xs"
                >
                  Vẫn mua
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void handleDrop(item)}
                  className="h-7 px-2 text-xs"
                >
                  Bỏ
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}
