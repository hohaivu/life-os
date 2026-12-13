"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import { getErrorMessage } from "@/lib/api";
import { fmtDate } from "@/lib/dates";
import {
  hasLedgerDecimalPrecision,
  MAX_FINANCE_DECIMAL_AMOUNT,
  parseFinanceInputNumber,
} from "@/lib/finance-commitments";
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
import type {
  CreateFinanceAccountPayload,
  CurrencyCode,
  SafeToSpendSettings,
  UpdateFinanceAccountPayload,
  UpdateSafeToSpendSettingsPayload,
} from "@/types/life-os";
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
import { FinanceCommitmentListState, type FinanceQueryState } from "./finance-commitment-shared";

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

export interface SafeToSpendAccountDraft {
  id: string;
  name: string;
  type: FinanceAccountType;
  balance: string;
  isNew?: boolean;
  balanceAsOf?: string | null;
}

export interface SafeToSpendSettingsDraft {
  paydayDayOfMonth: string;
  essentialsPerDay: string;
  minimumBuffer: string;
}

export interface SafeToSpendSavePlan {
  creates: CreateFinanceAccountPayload[];
  patches: Array<{ id: string; body: UpdateFinanceAccountPayload }>;
  settingsPatch: UpdateSafeToSpendSettingsPayload | null;
}

export function isLiabilityAccountType(type: string): boolean {
  const normalized = type.trim().toLowerCase();
  return normalized === "credit" || normalized === "debt";
}

function normalizeAccountType(type: string): FinanceAccountType {
  return (FINANCE_ACCOUNT_TYPES as readonly string[]).includes(type)
    ? (type as FinanceAccountType)
    : "bank";
}

export function draftFromFinanceAccount(account: FinanceAccountDTO): SafeToSpendAccountDraft {
  const type = normalizeAccountType(account.type);
  const comparableBalance = isLiabilityAccountType(type)
    ? Math.abs(account.balance)
    : account.balance;
  return {
    id: account.id,
    name: account.name,
    type,
    balance: String(comparableBalance),
    balanceAsOf: account.balanceAsOf,
  };
}

export function draftFromSafeToSpendSettings(
  settings: SafeToSpendSettings,
): SafeToSpendSettingsDraft {
  return {
    paydayDayOfMonth: settings.paydayDayOfMonth !== null ? String(settings.paydayDayOfMonth) : "",
    essentialsPerDay: String(settings.essentialsPerDay ?? 0),
    minimumBuffer: String(settings.minimumBuffer ?? 0),
  };
}

function parseSettingsNonNegativeAmount(
  raw: string,
  label: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: 0 };
  const parsed = parseFinanceInputNumber(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > MAX_FINANCE_DECIMAL_AMOUNT) {
    return { ok: false, error: `${label} cần là số từ 0 trở lên.` };
  }
  return { ok: true, value: parsed };
}

export function buildSafeToSpendSavePlan(params: {
  initialAccounts: ReadonlyArray<FinanceAccountDTO>;
  draftAccounts: ReadonlyArray<SafeToSpendAccountDraft>;
  initialSettings: SafeToSpendSettings;
  draftSettings: SafeToSpendSettingsDraft;
  currency: CurrencyCode;
}): { ok: true; plan: SafeToSpendSavePlan } | { ok: false; error: string } {
  const initialById = new Map(params.initialAccounts.map((acc) => [acc.id, acc]));
  const creates: CreateFinanceAccountPayload[] = [];
  const patches: Array<{ id: string; body: UpdateFinanceAccountPayload }> = [];

  for (const draft of params.draftAccounts) {
    const name = draft.name.trim();
    if (!name || name.length > 100) {
      return { ok: false, error: "Nhập tên tài khoản (1–100 ký tự)." };
    }
    if (!(FINANCE_ACCOUNT_TYPES as readonly string[]).includes(draft.type)) {
      return { ok: false, error: "Chọn loại tài khoản hợp lệ." };
    }

    const trimmedBalance = draft.balance.trim();
    let parsedBalance: number;
    if (!trimmedBalance) {
      if (!draft.isNew) {
        return { ok: false, error: `Nhập số dư hợp lệ cho tài khoản "${name}".` };
      }
      parsedBalance = 0;
    } else {
      parsedBalance = parseFinanceInputNumber(trimmedBalance);
    }

    if (
      !Number.isFinite(parsedBalance) ||
      parsedBalance < 0 ||
      parsedBalance > MAX_FINANCE_DECIMAL_AMOUNT ||
      !hasLedgerDecimalPrecision(parsedBalance)
    ) {
      return {
        ok: false,
        error: `Số dư của "${name}" phải từ 0 trở lên và tối đa 2 chữ số thập phân.`,
      };
    }

    if (draft.isNew) {
      creates.push({
        name,
        type: draft.type,
        balance: parsedBalance,
        currency: params.currency,
      });
      continue;
    }

    const orig = initialById.get(draft.id);
    if (!orig) continue;

    const origBalance = isLiabilityAccountType(orig.type) ? Math.abs(orig.balance) : orig.balance;
    const body: UpdateFinanceAccountPayload = {};

    if (name !== orig.name) {
      body.name = name;
    }
    if (draft.type !== orig.type) {
      body.type = draft.type;
    }
    if (parsedBalance !== origBalance) {
      body.balance = parsedBalance;
    }

    if (Object.keys(body).length > 0) {
      patches.push({ id: orig.id, body });
    }
  }

  const paydayTrimmed = params.draftSettings.paydayDayOfMonth.trim();
  let paydayDayOfMonth: number | null = null;
  if (paydayTrimmed !== "") {
    const parsedPayday = Number(paydayTrimmed);
    if (!Number.isInteger(parsedPayday) || parsedPayday < 1 || parsedPayday > 31) {
      return { ok: false, error: "Ngày nhận lương cần là số nguyên từ 1 đến 31." };
    }
    paydayDayOfMonth = parsedPayday;
  }

  const essentialsParsed = parseSettingsNonNegativeAmount(
    params.draftSettings.essentialsPerDay,
    "Chi thiết yếu mỗi ngày",
  );
  if (!essentialsParsed.ok) return essentialsParsed;

  const bufferParsed = parseSettingsNonNegativeAmount(
    params.draftSettings.minimumBuffer,
    "Khoản đệm tối thiểu",
  );
  if (!bufferParsed.ok) return bufferParsed;

  const settingsBody: UpdateSafeToSpendSettingsPayload = {};
  if (paydayDayOfMonth !== params.initialSettings.paydayDayOfMonth) {
    settingsBody.paydayDayOfMonth = paydayDayOfMonth;
  }
  if (essentialsParsed.value !== params.initialSettings.essentialsPerDay) {
    settingsBody.essentialsPerDay = essentialsParsed.value;
  }
  if (bufferParsed.value !== params.initialSettings.minimumBuffer) {
    settingsBody.minimumBuffer = bufferParsed.value;
  }

  return {
    ok: true,
    plan: {
      creates,
      patches,
      settingsPatch: Object.keys(settingsBody).length > 0 ? settingsBody : null,
    },
  };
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
  const [formError, setFormError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dirtyRef = useRef(false);
  const nextDraftSeqRef = useRef(1);

  const serverAccounts = accountsQuery.data?.accounts;

  useEffect(() => {
    if (!open) {
      dirtyRef.current = false;
      setFormError(null);
      return;
    }
    setDraftSettings(draftFromSafeToSpendSettings(settings));
    setFormError(null);
  }, [open, settings]);

  useEffect(() => {
    if (!open || !serverAccounts || dirtyRef.current) return;
    setDraftAccounts(serverAccounts.map(draftFromFinanceAccount));
  }, [open, serverAccounts]);

  const accountsState: FinanceQueryState =
    accountsQuery.isLoading && !serverAccounts
      ? "loading"
      : accountsQuery.isError && !serverAccounts
        ? "error"
        : "ready";

  const amountStep = currency === "VND" ? "1" : "0.01";
  const amountInputMode = currency === "VND" ? "numeric" : "decimal";
  const isBusy = saving || deletingId !== null;

  function updateAccountDraft(id: string, patch: Partial<SafeToSpendAccountDraft>) {
    dirtyRef.current = true;
    setFormError(null);
    setDraftAccounts((prev) => prev.map((acc) => (acc.id === id ? { ...acc, ...patch } : acc)));
  }

  function handleAddAccount() {
    dirtyRef.current = true;
    setFormError(null);
    const seq = nextDraftSeqRef.current++;
    setDraftAccounts((prev) => [
      ...prev,
      {
        id: `new-${seq}`,
        name: "",
        type: "bank",
        balance: "",
        isNew: true,
      },
    ]);
  }

  async function handleDeleteAccount(draft: SafeToSpendAccountDraft) {
    setFormError(null);
    if (draft.isNew) {
      dirtyRef.current = true;
      setDraftAccounts((prev) => prev.filter((item) => item.id !== draft.id));
      return;
    }

    setDeletingId(draft.id);
    try {
      await deleteAccount.mutateAsync(draft.id);
      dirtyRef.current = true;
      setDraftAccounts((prev) => prev.filter((item) => item.id !== draft.id));
      notify.success("Đã xóa tài khoản", draft.name);
    } catch (err) {
      setFormError(getErrorMessage(err, "Không thể xóa tài khoản"));
    } finally {
      setDeletingId(null);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);

    if (accountsState !== "ready") {
      setFormError("Đợi danh sách tài khoản tải xong trước khi lưu.");
      return;
    }

    const planned = buildSafeToSpendSavePlan({
      initialAccounts: serverAccounts ?? [],
      draftAccounts,
      initialSettings: settings,
      draftSettings,
      currency,
    });

    if (!planned.ok) {
      setFormError(planned.error);
      return;
    }

    const newDraftIds = draftAccounts.filter((d) => d.isNew).map((d) => d.id);
    const { creates, patches, settingsPatch } = planned.plan;

    setSaving(true);
    try {
      for (let i = 0; i < creates.length; i++) {
        const res = await createAccount.mutateAsync(creates[i]);
        const targetDraftId = newDraftIds[i];
        if (targetDraftId) {
          setDraftAccounts((prev) =>
            prev.map((d) => (d.id === targetDraftId ? draftFromFinanceAccount(res.account) : d)),
          );
        }
      }

      for (const patch of patches) {
        await updateAccount.mutateAsync({ id: patch.id, ...patch.body });
      }

      if (settingsPatch) {
        await updateSettings.mutateAsync(settingsPatch);
      }

      dirtyRef.current = false;
      notify.success("Đã lưu thiết lập chi tiêu linh hoạt");
      onOpenChange(false);
    } catch (err) {
      setFormError(getErrorMessage(err, "Không thể lưu thiết lập chi tiêu linh hoạt"));
    } finally {
      setSaving(false);
    }
  }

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
                errorLabel="Không thể tải danh sách tài khoản."
                emptyLabel="Chưa có tài khoản nào."
                onRetry={() => void accountsQuery.refetch()}
              />
            ) : draftAccounts.length === 0 ? (
              <p className="py-5 text-sm text-muted-foreground">
                Chưa có tài khoản nào. Thêm tài khoản tiền mặt, ngân hàng hoặc thẻ tín dụng để bắt
                đầu tính.
              </p>
            ) : (
              draftAccounts.map((draft) => {
                const isLiability = isLiabilityAccountType(draft.type);
                const hintText =
                  draft.type === "credit"
                    ? "Thẻ tín dụng: nhập số tiền bạn đang nợ."
                    : draft.type === "debt"
                      ? "Khoản nợ: nhập số tiền bạn đang nợ."
                      : ACCOUNT_TYPE_LABELS[draft.type];

                return (
                  <div
                    key={draft.id}
                    className="flex flex-col gap-3 border-b border-border py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <Input
                          value={draft.name}
                          onChange={(e) => updateAccountDraft(draft.id, { name: e.target.value })}
                          placeholder="Tên tài khoản (vd: Ví tiền mặt)"
                          aria-label="Tên tài khoản"
                          maxLength={100}
                          disabled={isBusy}
                          className="h-9 font-medium"
                        />
                        <Select
                          value={draft.type}
                          onValueChange={(value) =>
                            updateAccountDraft(draft.id, { type: value as FinanceAccountType })
                          }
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
                        {draft.balanceAsOf
                          ? ` · cập nhật lúc ${fmtDate(draft.balanceAsOf, "dd/MM HH:mm")}`
                          : ""}
                      </p>
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          min="0"
                          step={amountStep}
                          inputMode={amountInputMode}
                          value={draft.balance}
                          onChange={(e) =>
                            updateAccountDraft(draft.id, { balance: e.target.value })
                          }
                          placeholder="0"
                          aria-label={`Số dư ${draft.name || "tài khoản mới"}`}
                          disabled={isBusy}
                          className="h-9 w-full text-right tabular-nums sm:w-[150px]"
                        />
                        <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
                          {currency}
                          {isLiability ? " nợ" : ""}
                        </span>
                      </div>

                      <SafeToSpendActionButton
                        tone="ghost"
                        disabled={isBusy}
                        onClick={() => void handleDeleteAccount(draft)}
                        className="justify-start px-0 sm:px-3"
                      >
                        {deletingId === draft.id ? "Đang xóa..." : "Xóa tài khoản"}
                      </SafeToSpendActionButton>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="mt-3">
            <SafeToSpendActionButton
              tone="outline"
              disabled={isBusy || accountsState !== "ready"}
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
                onChange={(e) => {
                  setFormError(null);
                  setDraftSettings((prev) => ({ ...prev, paydayDayOfMonth: e.target.value }));
                }}
                placeholder="25"
                disabled={isBusy}
                className="h-11 tabular-nums"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="sts-essentials" className="text-sm font-medium">
                Chi thiết yếu mỗi ngày
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="sts-essentials"
                  type="number"
                  min="0"
                  step={amountStep}
                  inputMode={amountInputMode}
                  value={draftSettings.essentialsPerDay}
                  onChange={(e) => {
                    setFormError(null);
                    setDraftSettings((prev) => ({ ...prev, essentialsPerDay: e.target.value }));
                  }}
                  placeholder="0"
                  disabled={isBusy}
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
                <Input
                  id="sts-buffer"
                  type="number"
                  min="0"
                  step={amountStep}
                  inputMode={amountInputMode}
                  value={draftSettings.minimumBuffer}
                  onChange={(e) => {
                    setFormError(null);
                    setDraftSettings((prev) => ({ ...prev, minimumBuffer: e.target.value }));
                  }}
                  placeholder="0"
                  disabled={isBusy}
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
            <p
              role="alert"
              className="mt-3 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs text-foreground"
            >
              {formError}
            </p>
          )}

          <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse sm:justify-start">
            <SafeToSpendActionButton tone="primary" type="submit" disabled={isBusy}>
              {saving ? "Đang lưu..." : "Lưu tất cả số dư"}
            </SafeToSpendActionButton>
            <SafeToSpendActionButton
              tone="outline"
              disabled={isBusy}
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
