import {
  hasLedgerDecimalPrecision,
  MAX_FINANCE_DECIMAL_AMOUNT,
  parseFinanceInputNumber,
} from "@/lib/finance-commitments";
import { isLiabilityAccountType } from "@/lib/finance-safe-to-spend";
import type { FinanceAccountDTO } from "@/lib/hooks";
import { FINANCE_ACCOUNT_TYPES, type FinanceAccountType } from "@/lib/validators";
import type {
  CreateFinanceAccountPayload,
  CurrencyCode,
  SafeToSpendSettings,
  UpdateFinanceAccountPayload,
  UpdateSafeToSpendSettingsPayload,
} from "@/types/life-os";

export interface SafeToSpendAccountDraft {
  id: string;
  name: string;
  type: FinanceAccountType;
  currency: string;
  balance: string;
  isNew?: boolean;
  pendingDelete?: boolean;
  balanceAsOf?: string | null;
}

export interface SafeToSpendSettingsDraft {
  paydayDayOfMonth: string;
  essentialsPerDay: string;
  minimumBuffer: string;
}

export interface SafeToSpendSavePlan {
  creates: Array<{ draftId: string; body: CreateFinanceAccountPayload }>;
  patches: Array<{ id: string; body: UpdateFinanceAccountPayload }>;
  deletes: string[];
  settingsPatch: UpdateSafeToSpendSettingsPayload | null;
}

export interface SafeToSpendFormError {
  message: string;
  needsSignIn?: boolean;
}

function isFinanceAccountType(type: string): type is FinanceAccountType {
  return (FINANCE_ACCOUNT_TYPES as readonly string[]).includes(type);
}

function normalizeAccountType(type: string): FinanceAccountType {
  return isFinanceAccountType(type) ? type : "bank";
}

function comparableAccountBalance(type: string, balance: number): number {
  return isLiabilityAccountType(type) ? Math.abs(balance) : balance;
}

/** Convert a stored `FinanceAccountDTO` into an editable row draft, keeping its stored currency. */
export function draftFromFinanceAccount(account: FinanceAccountDTO): SafeToSpendAccountDraft {
  const type = normalizeAccountType(account.type);
  return {
    id: account.id,
    name: account.name,
    type,
    currency: account.currency?.trim().toUpperCase() || "VND",
    balance: String(comparableAccountBalance(type, account.balance)),
    balanceAsOf: account.balanceAsOf,
  };
}

/** Convert `SafeToSpendSettings` into editable form strings. */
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

/**
 * Validate setup drafts and compute minimal creates, patches, staged deletes, and settings patches
 * against the snapshot that seeded the editor.
 */
export function buildSafeToSpendSavePlan(params: {
  initialAccounts: ReadonlyArray<FinanceAccountDTO>;
  draftAccounts: ReadonlyArray<SafeToSpendAccountDraft>;
  initialSettings: SafeToSpendSettings;
  draftSettings: SafeToSpendSettingsDraft;
  currency: CurrencyCode;
}): { ok: true; plan: SafeToSpendSavePlan } | { ok: false; error: string } {
  const initialById = new Map(params.initialAccounts.map((acc) => [acc.id, acc]));
  const creates: SafeToSpendSavePlan["creates"] = [];
  const patches: SafeToSpendSavePlan["patches"] = [];
  const deletes: string[] = [];

  for (const draft of params.draftAccounts) {
    if (draft.pendingDelete) {
      if (!draft.isNew && initialById.has(draft.id)) {
        deletes.push(draft.id);
      }
      continue;
    }

    const name = draft.name.trim();
    if (!name || name.length > 100) {
      return { ok: false, error: "Nhập tên tài khoản (1–100 ký tự)." };
    }
    if (!isFinanceAccountType(draft.type)) {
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

    if (parsedBalance === 0) {
      parsedBalance = 0;
    }

    const isLiability = isLiabilityAccountType(draft.type);
    const minAllowed = isLiability ? 0 : -MAX_FINANCE_DECIMAL_AMOUNT;
    if (
      !Number.isFinite(parsedBalance) ||
      parsedBalance < minAllowed ||
      parsedBalance > MAX_FINANCE_DECIMAL_AMOUNT ||
      !hasLedgerDecimalPrecision(parsedBalance)
    ) {
      return {
        ok: false,
        error: isLiability
          ? `Số dư của "${name}" phải từ 0 trở lên và tối đa 2 chữ số thập phân.`
          : `Số dư của "${name}" không hợp lệ (tối đa 2 chữ số thập phân).`,
      };
    }

    if (draft.isNew) {
      const normalizedCurrency = draft.currency?.trim().toUpperCase();
      const createCurrency: CurrencyCode =
        normalizedCurrency === "USD" || normalizedCurrency === "VND"
          ? normalizedCurrency
          : params.currency;
      creates.push({
        draftId: draft.id,
        body: {
          name,
          type: draft.type,
          balance: parsedBalance,
          currency: createCurrency,
        },
      });
      continue;
    }

    const orig = initialById.get(draft.id);
    if (!orig) continue;

    const origBalance = comparableAccountBalance(draft.type, orig.balance);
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
      deletes,
      settingsPatch: Object.keys(settingsBody).length > 0 ? settingsBody : null,
    },
  };
}

function extractErrorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
      if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
      if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
    } catch {
      return "";
    }
  }
  return trimmed;
}

/** Map fetch/mutation failures into calm, actionable Vietnamese copy without exposing raw JSON. */
export function formatSafeToSpendMutationError(
  err: unknown,
  fallback = "Không thể lưu thiết lập chi tiêu linh hoạt. Bạn thử lại sau nhé.",
): SafeToSpendFormError {
  const rawStatus =
    typeof err === "object" && err !== null && "status" in err
      ? (err as { status?: unknown }).status
      : undefined;
  const status = typeof rawStatus === "number" ? rawStatus : null;
  const normalizedLower = extractErrorText(err).toLowerCase();

  if (status === 401 || normalizedLower === "unauthorized") {
    return {
      message:
        "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại rồi thử lưu lại; các thay đổi bạn vừa nhập vẫn được giữ.",
      needsSignIn: true,
    };
  }
  if (status === 403 || normalizedLower === "forbidden") {
    return {
      message: "Bạn chưa có quyền thực hiện thay đổi này. Vui lòng đăng nhập lại rồi thử lại.",
      needsSignIn: true,
    };
  }
  if (status === 404) {
    return {
      message: "Tài khoản này không còn trong danh sách. Hãy tải lại danh sách rồi thử lưu.",
    };
  }
  if (status === 400 || status === 422) {
    return {
      message:
        "Thông tin chưa hợp lệ. Hãy kiểm tra lại tên tài khoản, số dư và cài đặt rồi thử lưu.",
    };
  }
  if (status !== null && status >= 500) {
    return {
      message:
        "Máy chủ đang bận, chưa thể lưu lúc này. Các thay đổi vẫn được giữ, bạn thử lại sau ít phút.",
    };
  }
  if (err instanceof TypeError) {
    return {
      message:
        "Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lưu lại; các thay đổi vẫn được giữ.",
    };
  }

  return { message: fallback };
}
