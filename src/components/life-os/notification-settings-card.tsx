"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { usePreferences, useUpdatePreferences } from "@/lib/hooks";
import {
  DEFAULT_QUIET_HOURS,
  HHMM_REGEX,
  resolveNotificationPrefs,
  type NotificationGroup,
  type NotificationPrefs,
  type QuietHoursWindow,
} from "@/lib/notification-policy";
import { notify } from "@/lib/toast";
import { requestNotificationPermission, sendNotification } from "./notifications";

type SettingRowState = "on" | "off" | "locked" | "held";
type BrowserPermissionState = NotificationPermission | "unsupported";
type OptionalGroupKey = Exclude<NotificationGroup, "consequence">;

interface GroupRowConfig {
  key: OptionalGroupKey;
  title: string;
  description: string;
}

const OPTIONAL_GROUPS: readonly GroupRowConfig[] = [
  {
    key: "voluntary",
    title: "Mục tiêu bạn chọn",
    description: "Nhắc giữa trưa và việc đến hạn hôm nay.",
  },
  {
    key: "suggestion",
    title: "Gợi ý cải thiện",
    description: "Check-in buổi tối kèm một gợi ý nhỏ.",
  },
  {
    key: "info",
    title: "Chỉ để biết",
    description: "Tóm tắt buổi sáng và tổng kết tuần.",
  },
];

const HELD_DESCRIPTION =
  "Đang bỏ qua trong Chế độ yên tĩnh; thông báo mới sẽ tiếp tục khi bạn tắt.";

const permissionListeners = new Set<() => void>();

function subscribeBrowserPermission(listener: () => void): () => void {
  permissionListeners.add(listener);
  return () => {
    permissionListeners.delete(listener);
  };
}

function notifyBrowserPermissionListeners() {
  for (const listener of permissionListeners) {
    listener();
  }
}

function getBrowserPermissionSnapshot(): BrowserPermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

function getBrowserPermissionServerSnapshot(): BrowserPermissionState {
  return "default";
}

function SettingRow({
  id,
  title,
  description,
  state,
  disabled,
  onCheckedChange,
}: {
  id?: string;
  title: string;
  description: string;
  state: SettingRowState;
  disabled?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}) {
  return (
    <div
      className="flex items-center justify-between gap-4 border-b border-border py-4"
      data-state={state}
    >
      <div className="flex min-w-0 flex-col gap-1">
        {state === "locked" ? (
          <span className="text-sm font-medium text-foreground">{title}</span>
        ) : (
          <label htmlFor={id} className="cursor-pointer text-sm font-medium text-foreground">
            {title}
          </label>
        )}
        <span className="text-xs leading-[1.5] text-muted-foreground">{description}</span>
      </div>
      {state === "locked" ? (
        <span className="inline-flex shrink-0 items-center">
          <span
            aria-hidden="true"
            className="inline-flex h-[1.15rem] w-8 items-center rounded-full border border-transparent bg-primary opacity-50 shadow-xs"
          >
            <span className="pointer-events-none block size-4 translate-x-[calc(100%-2px)] rounded-full bg-background ring-0 dark:bg-primary-foreground" />
          </span>
          <span className="sr-only">Luôn bật</span>
        </span>
      ) : (
        <Switch
          id={id}
          checked={state === "on" || state === "held"}
          disabled={disabled}
          onCheckedChange={onCheckedChange}
          aria-label={title}
          className={state === "held" ? "data-[state=checked]:bg-muted-foreground" : undefined}
        />
      )}
    </div>
  );
}

function TimeField({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label
      htmlFor={id}
      className="flex min-w-[120px] flex-col gap-1 rounded-md border border-border bg-background px-4 py-2 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input
        id={id}
        type="time"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="h-auto w-auto border-0 bg-transparent p-0 text-base font-semibold text-foreground shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
      />
    </label>
  );
}

function resolveGroupRowState(enabled: boolean, quietMode: boolean): SettingRowState {
  if (!enabled) return "off";
  return quietMode ? "held" : "on";
}

function getBrowserPermissionDescription(permission: BrowserPermissionState): string {
  switch (permission) {
    case "granted":
      return "Đã cho phép.";
    case "denied":
      return "Đã chặn — mở cài đặt trình duyệt để bật lại.";
    case "unsupported":
      return "Trình duyệt này không hỗ trợ thông báo.";
    case "default":
      return "Chưa cho phép.";
  }
}

export function NotificationSettingsCard() {
  const { data: prefs, isPending } = usePreferences();
  const updatePreferences = useUpdatePreferences();
  const [rememberedQuietHours, setRememberedQuietHours] =
    useState<QuietHoursWindow>(DEFAULT_QUIET_HOURS);
  const browserPermission = useSyncExternalStore(
    subscribeBrowserPermission,
    getBrowserPermissionSnapshot,
    getBrowserPermissionServerSnapshot,
  );

  const notifications = resolveNotificationPrefs(prefs?.notifications);
  const controlsDisabled = isPending && !prefs;

  function patchNotifications(patch: Partial<NotificationPrefs>) {
    updatePreferences.mutate(
      { notifications: patch },
      {
        onError: () => {
          notify.error("Không thể lưu cài đặt thông báo");
        },
      },
    );
  }

  function handleQuietHoursToggle(checked: boolean) {
    if (!checked) {
      if (notifications.quietHours) {
        setRememberedQuietHours(notifications.quietHours);
      }
      patchNotifications({ quietHours: null });
      return;
    }
    patchNotifications({ quietHours: notifications.quietHours ?? rememberedQuietHours });
  }

  function handleQuietBoundaryChange(boundary: "start" | "end", nextValue: string) {
    if (!notifications.quietHours || !HHMM_REGEX.test(nextValue)) return;
    patchNotifications({
      quietHours: {
        ...notifications.quietHours,
        [boundary]: nextValue,
      },
    });
  }

  async function handleEnableBrowser() {
    const granted = await requestNotificationPermission();
    notifyBrowserPermissionListeners();
    if (granted) {
      notify.success("Đã bật thông báo trên trình duyệt");
      sendNotification("Life OS", "Thông báo trên trình duyệt đã sẵn sàng.");
    } else {
      notify.error("Trình duyệt chưa cho phép thông báo");
    }
  }

  return (
    <div className="rounded-lg border border-border bg-background p-4 sm:p-6">
      <h3 className="text-base font-semibold text-foreground">Thông báo</h3>

      <SettingRow
        title="Nhắc việc quan trọng"
        description="Luôn bật, vì đây là việc có hậu quả thật."
        state="locked"
      />

      {OPTIONAL_GROUPS.map((group) => {
        const rowState = resolveGroupRowState(notifications[group.key], notifications.quietMode);
        return (
          <SettingRow
            key={group.key}
            id={`notif-group-${group.key}`}
            title={group.title}
            description={rowState === "held" ? HELD_DESCRIPTION : group.description}
            state={rowState}
            disabled={controlsDisabled}
            onCheckedChange={(checked) => patchNotifications({ [group.key]: checked })}
          />
        );
      })}

      <SettingRow
        id="notif-quiet-mode"
        title="Chế độ yên tĩnh"
        description={
          notifications.quietMode
            ? "Đang bật: nhóm 2–4 được bỏ qua cho đến khi bạn tắt."
            : "Bỏ qua nhóm 2–4 cho đến khi bạn tắt."
        }
        state={notifications.quietMode ? "on" : "off"}
        disabled={controlsDisabled}
        onCheckedChange={(checked) => patchNotifications({ quietMode: checked })}
      />

      <SettingRow
        id="notif-quiet-hours"
        title="Giờ yên tĩnh"
        description="Bỏ qua nhóm 2–4 trong khung giờ này."
        state={notifications.quietHours !== null ? "on" : "off"}
        disabled={controlsDisabled}
        onCheckedChange={handleQuietHoursToggle}
      />

      {notifications.quietHours !== null && (
        <div className="flex flex-wrap gap-4 border-b border-border py-4">
          <TimeField
            id="notif-quiet-start"
            label="Bắt đầu"
            value={notifications.quietHours.start}
            disabled={controlsDisabled}
            onChange={(value) => handleQuietBoundaryChange("start", value)}
          />
          <TimeField
            id="notif-quiet-end"
            label="Kết thúc"
            value={notifications.quietHours.end}
            disabled={controlsDisabled}
            onChange={(value) => handleQuietBoundaryChange("end", value)}
          />
        </div>
      )}

      <div className="flex flex-col items-start gap-2 pt-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-foreground">Thông báo trên trình duyệt</span>
          <span className="text-xs leading-[1.5] text-muted-foreground">
            {getBrowserPermissionDescription(browserPermission)}
          </span>
        </div>
        {browserPermission === "default" && (
          <Button type="button" onClick={handleEnableBrowser}>
            Cho phép
          </Button>
        )}
      </div>
    </div>
  );
}
