"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { fmtDate } from "@/lib/dates";
import { isLiabilityAccountType } from "@/lib/finance-safe-to-spend";
import {
  useCreateFinanceAccount,
  useDeleteFinanceAccount,
  useFinanceAccounts,
  useUpdateFinanceAccount,
  useUpdateSafeToSpendSettings,
  type FinanceAccountDTO,
} from "@/lib/hooks";
import { notify } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { FINANCE_ACCOUNT_TYPES, type FinanceAccountType } from "@/lib/validators";
import type { CurrencyCode, SafeToSpendSettings } from "@/types/life-os";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  FinanceAmountInput,
  FinanceCommitmentListState,
  getFinanceQueryState,
} from "./finance-commitment-shared";
import {
  buildSafeToSpendSavePlan,
  draftFromFinanceAccount,
  draftFromSafeToSpendSettings,
  formatSafeToSpendMutationError,
  type SafeToSpendAccountDraft,
  type SafeToSpendFormError,
  type SafeToSpendSavePlan,
  type SafeToSpendSettingsDraft,
} from "./finance-safe-to-spend-setup-plan";

export {
  buildSafeToSpendSavePlan,
  draftFromFinanceAccount,
  draftFromSafeToSpendSettings,
  formatSafeToSpendMutationError,
  type SafeToSpendAccountDraft,
  type SafeToSpendFormError,
  type SafeToSpendSavePlan,
  type SafeToSpendSettingsDraft,
};

export type SafeToSpendButtonTone = "primary" | "outline" | "ghost";

const BUTTON_TONE_CLASSES: Record<SafeToSpendButtonTone, string> = {
  primary: "border-primary bg-primary text-primary-foreground hover:bg-primary/90",
  outline:
    "border-border bg-background text-foreground hover:bg-accent hover:text-accent-foreground",
  ghost:
    "border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
};

export function SafeToSpendActionButton({
  tone = "outline",
  type = "button",
  className,
  ...props
}: ComponentProps<"button"> & {
  tone?: SafeToSpendButtonTone;
}) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-h-11 items-center justify-center rounded-md border px-4 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
        BUTTON_TONE_CLASSES[tone],
        className,
      )}
      {...props}
    />
  );
}

const ACCOUNT_TYPE_LABELS: Record<FinanceAccountType, string> = {
  cash: "Tiền mặt",
  bank: "Ngân hàng",
  credit: "Thẻ tín dụng",
  savings: "Tiết kiệm",
  debt: "Khoản nợ",
};

export interface SafeToSpendAccountRowProps {
  draft: SafeToSpendAccountDraft;
  fallbackCurrency: CurrencyCode;
  isBusy: boolean;
  onUpdate: (patch: Partial<SafeToSpendAccountDraft>) => void;
  onDelete: () => void;
  onUndoDelete: () => void;
}

export function SafeToSpendAccountRow({
  draft,
  fallbackCurrency,
  isBusy,
  onUpdate,
  onDelete,
  onUndoDelete,
}: SafeToSpendAccountRowProps) {
  if (draft.pendingDelete) {
    return (
      <div className="flex flex-col gap-3 border-b border-border bg-muted/30 px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium text-foreground">
            Sẽ xóa tài khoản &ldquo;{draft.name.trim() || "này"}&rdquo; khi lưu
          </p>
          <p className="text-xs text-muted-foreground">
            Các giao dịch đã ghi vẫn được giữ nguyên nhưng sẽ bỏ liên kết với tài khoản này.
          </p>
        </div>
        <SafeToSpendActionButton tone="outline" disabled={isBusy} onClick={onUndoDelete}>
          Hoàn tác
        </SafeToSpendActionButton>
      </div>
    );
  }

  const isLiability = isLiabilityAccountType(draft.type);
  const rowCurrency = draft.currency || fallbackCurrency;
  const hintText = isLiability
    ? `${ACCOUNT_TYPE_LABELS[draft.type]}: nhập số tiền bạn đang nợ.`
    : ACCOUNT_TYPE_LABELS[draft.type];

  return (
    <div className="flex flex-col gap-3 border-b border-border py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={draft.name}
            onChange={(e) => onUpdate({ name: e.target.value })}
            placeholder="Tên tài khoản (vd: Ví tiền mặt)"
            aria-label="Tên tài khoản"
            maxLength={100}
            disabled={isBusy}
            className="h-9 font-medium"
          />
          <Select
            value={draft.type}
            onValueChange={(value) => onUpdate({ type: value as FinanceAccountType })}
            disabled={isBusy}
          >
            <SelectTrigger
              aria-label={`Loại tài khoản ${draft.name || "mới"}`}
              className="h-9 w-full sm:w-[150px]"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FINANCE_ACCOUNT_TYPES.map((accountType) => (
                <SelectItem key={accountType} value={accountType}>
                  {ACCOUNT_TYPE_LABELS[accountType]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="text-xs text-muted-foreground">
          {hintText}
          {draft.balanceAsOf ? ` · cập nhật lúc ${fmtDate(draft.balanceAsOf, "dd/MM HH:mm")}` : ""}
        </p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex items-center gap-2">
          <FinanceAmountInput
            currency={rowCurrency}
            min={isLiability ? "0" : undefined}
            allowNegative={!isLiability}
            value={draft.balance}
            onChange={(e) => onUpdate({ balance: e.target.value })}
            placeholder="0"
            aria-label={`Số dư ${draft.name || "tài khoản mới"} (${rowCurrency}${isLiability ? " nợ" : ""})`}
            disabled={isBusy}
            className="h-9 w-full text-right tabular-nums sm:w-[150px]"
          />
          <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
            {rowCurrency}
            {isLiability ? " nợ" : ""}
          </span>
        </div>

        <SafeToSpendActionButton
          tone="ghost"
          disabled={isBusy}
          onClick={onDelete}
          className="justify-start px-0 sm:px-3"
        >
          Xóa tài khoản
        </SafeToSpendActionButton>
      </div>
    </div>
  );
}

export interface FinanceSafeToSpendSetupProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currency: CurrencyCode;
  settings: SafeToSpendSettings;
}

export function FinanceSafeToSpendSetup({
  open,
  onOpenChange,
  currency,
  settings,
}: FinanceSafeToSpendSetupProps) {
  const accountsQuery = useFinanceAccounts(open);
  const createAccount = useCreateFinanceAccount();
  const updateAccount = useUpdateFinanceAccount();
  const deleteAccount = useDeleteFinanceAccount();
  const updateSettings = useUpdateSafeToSpendSettings();

  const [draftAccounts, setDraftAccounts] = useState<SafeToSpendAccountDraft[]>([]);
  const [draftSettings, setDraftSettings] = useState<SafeToSpendSettingsDraft>(() =>
    draftFromSafeToSpendSettings(settings),
  );
  const [formError, setFormError] = useState<SafeToSpendFormError | null>(null);
  const [saving, setSaving] = useState(false);

  const accountsDirtyRef = useRef(false);
  const settingsDirtyRef = useRef(false);
  const seededAccountsRef = useRef<FinanceAccountDTO[]>([]);
  const seededSettingsRef = useRef<SafeToSpendSettings>(settings);
  const nextDraftSeqRef = useRef(1);

  const serverAccounts = accountsQuery.data?.accounts;

  useEffect(() => {
    if (!open) {
      accountsDirtyRef.current = false;
      settingsDirtyRef.current = false;
      seededAccountsRef.current = [];
      setFormError(null);
      return;
    }
    if (!settingsDirtyRef.current) {
      seededSettingsRef.current = settings;
      setDraftSettings(draftFromSafeToSpendSettings(settings));
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open || !serverAccounts || accountsDirtyRef.current) return;
    seededAccountsRef.current = serverAccounts;
    setDraftAccounts(serverAccounts.map(draftFromFinanceAccount));
  }, [open, serverAccounts]);

  const accountsState = getFinanceQueryState(
    accountsQuery.isLoading,
    accountsQuery.isError,
    Boolean(serverAccounts),
  );

  function updateAccountDraft(id: string, patch: Partial<SafeToSpendAccountDraft>) {
    accountsDirtyRef.current = true;
    setFormError(null);
    setDraftAccounts((prev) => prev.map((acc) => (acc.id === id ? { ...acc, ...patch } : acc)));
  }

  function updateSettingsDraft(field: keyof SafeToSpendSettingsDraft, value: string) {
    settingsDirtyRef.current = true;
    setFormError(null);
    setDraftSettings((prev) => ({ ...prev, [field]: value }));
  }

  function handleAddAccount() {
    accountsDirtyRef.current = true;
    setFormError(null);
    const seq = nextDraftSeqRef.current++;
    setDraftAccounts((prev) => [
      ...prev,
      {
        id: `new-${seq}`,
        name: "",
        type: "bank",
        currency,
        balance: "",
        isNew: true,
      },
    ]);
  }

  function handleDeleteAccount(draft: SafeToSpendAccountDraft) {
    accountsDirtyRef.current = true;
    setFormError(null);
    if (draft.isNew) {
      setDraftAccounts((prev) => prev.filter((item) => item.id !== draft.id));
      return;
    }
    setDraftAccounts((prev) =>
      prev.map((item) => (item.id === draft.id ? { ...item, pendingDelete: true } : item)),
    );
  }

  function handleUndoDeleteAccount(id: string) {
    setFormError(null);
    setDraftAccounts((prev) =>
      prev.map((item) => (item.id === id ? { ...item, pendingDelete: false } : item)),
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (accountsState !== "ready") {
      setFormError({ message: "Đợi danh sách tài khoản tải xong trước khi lưu." });
      return;
    }

    const planned = buildSafeToSpendSavePlan({
      initialAccounts: seededAccountsRef.current,
      draftAccounts,
      initialSettings: seededSettingsRef.current,
      draftSettings,
      currency,
    });

    if (!planned.ok) {
      setFormError({ message: planned.error });
      return;
    }

    const { creates, patches, deletes, settingsPatch } = planned.plan;

    setSaving(true);
    try {
      for (const create of creates) {
        const res = await createAccount.mutateAsync(create.body);
        seededAccountsRef.current = [...seededAccountsRef.current, res.account];
        setDraftAccounts((prev) =>
          prev.map((d) => (d.id === create.draftId ? draftFromFinanceAccount(res.account) : d)),
        );
      }

      const mutationTasks: Array<Promise<void>> = [
        ...patches.map(async (patch) => {
          const res = await updateAccount.mutateAsync({ id: patch.id, ...patch.body });
          seededAccountsRef.current = seededAccountsRef.current.map((acc) =>
            acc.id === res.account.id ? res.account : acc,
          );
          setDraftAccounts((prev) =>
            prev.map((d) => (d.id === res.account.id ? draftFromFinanceAccount(res.account) : d)),
          );
        }),
        ...deletes.map(async (id) => {
          await deleteAccount.mutateAsync(id);
          seededAccountsRef.current = seededAccountsRef.current.filter((acc) => acc.id !== id);
          setDraftAccounts((prev) => prev.filter((d) => d.id !== id));
        }),
        ...(settingsPatch
          ? [
              updateSettings.mutateAsync(settingsPatch).then(() => {
                seededSettingsRef.current = { ...seededSettingsRef.current, ...settingsPatch };
              }),
            ]
          : []),
      ];

      const settled = await Promise.allSettled(mutationTasks);
      const failed = settled.find(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      if (failed) {
        throw failed.reason;
      }

      accountsDirtyRef.current = false;
      settingsDirtyRef.current = false;
      notify.success("Đã lưu thiết lập chi tiêu linh hoạt");
      onOpenChange(false);
    } catch (err) {
      setFormError(formatSafeToSpendMutationError(err));
    } finally {
      setSaving(false);
    }
  }

  const accountsErrorLabel = accountsQuery.isError
    ? formatSafeToSpendMutationError(accountsQuery.error, "Không thể tải danh sách tài khoản.")
        .message
    : "Không thể tải danh sách tài khoản.";

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto p-4 sm:max-w-[720px] sm:p-6">
        <SheetHeader className="p-0 pr-8">
          <SheetTitle className="text-lg font-semibold">Thiết lập chi tiêu linh hoạt</SheetTitle>
          <SheetDescription className="text-sm text-muted-foreground">
            Mình dùng lần cập nhật gần nhất để tính, nên bạn nên lưu tất cả số dư cùng lúc.
          </SheetDescription>
        </SheetHeader>

        <form onSubmit={handleSave} className="mt-4">
          <div className="border-t border-border">
            {accountsState !== "ready" ? (
              <FinanceCommitmentListState
                state={accountsState}
                loadingLabel="Đang tải danh sách tài khoản..."
                errorLabel={accountsErrorLabel}
                emptyLabel="Chưa có tài khoản nào."
                onRetry={() => void accountsQuery.refetch()}
              />
            ) : draftAccounts.length === 0 ? (
              <p className="py-5 text-sm text-muted-foreground">
                Chưa có tài khoản nào. Thêm tài khoản tiền mặt, ngân hàng hoặc thẻ tín dụng để bắt
                đầu tính.
              </p>
            ) : (
              draftAccounts.map((draft) => (
                <SafeToSpendAccountRow
                  key={draft.id}
                  draft={draft}
                  fallbackCurrency={currency}
                  isBusy={saving}
                  onUpdate={(patch) => updateAccountDraft(draft.id, patch)}
                  onDelete={() => handleDeleteAccount(draft)}
                  onUndoDelete={() => handleUndoDeleteAccount(draft.id)}
                />
              ))
            )}
          </div>

          <div className="mt-3">
            <SafeToSpendActionButton
              tone="outline"
              disabled={saving || accountsState !== "ready"}
              onClick={handleAddAccount}
            >
              Thêm tài khoản
            </SafeToSpendActionButton>
          </div>

          <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="sts-payday" className="text-sm font-medium">
                Ngày nhận lương (1–31)
              </Label>
              <Input
                id="sts-payday"
                type="number"
                min="1"
                max="31"
                step="1"
                inputMode="numeric"
                value={draftSettings.paydayDayOfMonth}
                onChange={(e) => updateSettingsDraft("paydayDayOfMonth", e.target.value)}
                placeholder="25"
                disabled={saving}
                className="h-11 tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="sts-essentials" className="text-sm font-medium">
                Chi thiết yếu mỗi ngày
              </Label>
              <div className="flex items-center gap-2">
                <FinanceAmountInput
                  id="sts-essentials"
                  currency={currency}
                  min="0"
                  value={draftSettings.essentialsPerDay}
                  onChange={(e) => updateSettingsDraft("essentialsPerDay", e.target.value)}
                  placeholder="0"
                  disabled={saving}
                  className="h-11 tabular-nums"
                />
                <span className="shrink-0 text-xs text-muted-foreground">{currency}</span>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sts-buffer" className="text-sm font-medium">
                Khoản đệm tối thiểu
              </Label>
              <div className="flex items-center gap-2">
                <FinanceAmountInput
                  id="sts-buffer"
                  currency={currency}
                  min="0"
                  value={draftSettings.minimumBuffer}
                  onChange={(e) => updateSettingsDraft("minimumBuffer", e.target.value)}
                  placeholder="0"
                  disabled={saving}
                  className="h-11 tabular-nums"
                />
                <span className="shrink-0 text-xs text-muted-foreground">{currency}</span>
              </div>
            </div>
          </div>

          <p className="mt-3 text-xs text-muted-foreground">
            Tiết kiệm không tính vào chi tiêu linh hoạt.
          </p>

          {formError && (
            <div
              role="alert"
              className="mt-3 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-foreground"
            >
              <span>{formError.message}</span>
              {formError.needsSignIn && (
                <a
                  href="/login"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-1.5 font-medium underline underline-offset-2"
                >
                  Đăng nhập lại
                </a>
              )}
            </div>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse sm:justify-start">
            <SafeToSpendActionButton tone="primary" type="submit" disabled={saving}>
              {saving ? "Đang lưu..." : "Lưu tất cả số dư"}
            </SafeToSpendActionButton>
            <SafeToSpendActionButton
              tone="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Hủy
            </SafeToSpendActionButton>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
