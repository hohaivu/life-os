import { describe, expect, it } from "vite-plus/test";
import {
  DEFAULT_NOTIFICATION_PREFS,
  JOB_GROUP,
  resolveNotificationPrefs,
  shouldSend,
  type NotificationGroup,
  type NotificationPrefs,
  type ShouldSendResult,
} from "@/lib/notification-policy";

describe("notification-policy", () => {
  it("maps cron jobs to the four notification groups", () => {
    expect(JOB_GROUP).toEqual({
      reminders: "consequence",
      midday: "voluntary",
      evening: "suggestion",
      morning: "info",
      weekly: "info",
    });
  });

  it("always allows consequence notifications regardless of quiet mode, switches, quiet hours, or timezone", () => {
    const restrictivePrefs: NotificationPrefs = {
      voluntary: false,
      suggestion: false,
      info: false,
      quietMode: true,
      quietHours: { start: "00:00", end: "23:59" },
    };

    const cases: Array<{ prefs?: Partial<NotificationPrefs> | null; now: string; tz: string }> = [
      { prefs: undefined, now: "2026-12-13T16:30:00.000Z", tz: "Asia/Ho_Chi_Minh" },
      { prefs: restrictivePrefs, now: "2026-12-13T16:30:00.000Z", tz: "Asia/Ho_Chi_Minh" },
      { prefs: restrictivePrefs, now: "2026-12-13T05:00:00.000Z", tz: "UTC" },
      { prefs: null, now: "2026-12-13T23:45:00.000Z", tz: "America/New_York" },
    ];

    for (const c of cases) {
      expect(shouldSend(c.prefs, "consequence", new Date(c.now), c.tz)).toEqual({ send: true });
    }
  });

  it.each<{
    label: string;
    group: Exclude<NotificationGroup, "consequence">;
    prefs?: Partial<NotificationPrefs>;
    now: string;
    tz: string;
    expected: ShouldSendResult;
  }>([
    // Precedence: quiet_mode > group_off > quiet_hours
    {
      label: "quietMode holds voluntary even when group is off and inside quiet hours",
      group: "voluntary",
      prefs: { voluntary: false, quietMode: true, quietHours: { start: "22:00", end: "07:00" } },
      now: "2026-12-13T16:30:00.000Z", // 23:30 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "quiet_mode" },
    },
    {
      label: "quietMode holds suggestion",
      group: "suggestion",
      prefs: { quietMode: true },
      now: "2026-12-13T05:00:00.000Z", // 12:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "quiet_mode" },
    },
    {
      label: "quietMode holds info",
      group: "info",
      prefs: { quietMode: true },
      now: "2026-12-13T05:00:00.000Z", // 12:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "quiet_mode" },
    },
    {
      label: "group_off takes precedence over quiet_hours",
      group: "suggestion",
      prefs: { suggestion: false, quietHours: { start: "22:00", end: "07:00" } },
      now: "2026-12-13T16:30:00.000Z", // 23:30 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "group_off" },
    },
    {
      label: "group_off holds info during daytime",
      group: "info",
      prefs: { info: false },
      now: "2026-12-13T05:00:00.000Z", // 12:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "group_off" },
    },
    {
      label: "group_off holds voluntary during daytime",
      group: "voluntary",
      prefs: { voluntary: false },
      now: "2026-12-13T05:00:00.000Z", // 12:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "group_off" },
    },
    // Wrap-midnight window 22:00-07:00 in Asia/Ho_Chi_Minh (+07:00)
    {
      label: "21:59 local is outside wrap-midnight window",
      group: "voluntary",
      now: "2026-12-13T14:59:00.000Z", // 21:59 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: true },
    },
    {
      label: "22:00 local start boundary is inside wrap-midnight window",
      group: "voluntary",
      now: "2026-12-13T15:00:00.000Z", // 22:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "quiet_hours" },
    },
    {
      label: "23:30 local is inside wrap-midnight window",
      group: "info",
      now: "2026-12-13T16:30:00.000Z", // 23:30 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "quiet_hours" },
    },
    {
      label: "00:00 local midnight is inside wrap-midnight window",
      group: "suggestion",
      now: "2026-12-13T17:00:00.000Z", // 00:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "quiet_hours" },
    },
    {
      label: "06:59 local is inside wrap-midnight window",
      group: "voluntary",
      now: "2026-12-13T23:59:00.000Z", // 06:59 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "quiet_hours" },
    },
    {
      label: "07:00 local end boundary is outside wrap-midnight window",
      group: "voluntary",
      now: "2026-12-14T00:00:00.000Z", // 07:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: true },
    },
    // Same UTC instant compared across timezones
    {
      label: "2026-12-13T16:30Z is 16:30 UTC (allowed)",
      group: "voluntary",
      now: "2026-12-13T16:30:00.000Z",
      tz: "UTC",
      expected: { send: true },
    },
    // Same-day window 13:00-15:00
    {
      label: "same-day window allows 12:59",
      group: "suggestion",
      prefs: { quietHours: { start: "13:00", end: "15:00" } },
      now: "2026-12-13T05:59:00.000Z", // 12:59 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: true },
    },
    {
      label: "same-day window holds 13:00",
      group: "suggestion",
      prefs: { quietHours: { start: "13:00", end: "15:00" } },
      now: "2026-12-13T06:00:00.000Z", // 13:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: false, reason: "quiet_hours" },
    },
    {
      label: "same-day window allows 15:00 end boundary",
      group: "suggestion",
      prefs: { quietHours: { start: "13:00", end: "15:00" } },
      now: "2026-12-13T08:00:00.000Z", // 15:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: true },
    },
    // Degenerate and disabled quiet hours
    {
      label: "start === end means no quiet window",
      group: "info",
      prefs: { quietHours: { start: "22:00", end: "22:00" } },
      now: "2026-12-13T15:00:00.000Z", // 22:00 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: true },
    },
    {
      label: "quietHours null disables quiet hours at 23:30 local",
      group: "voluntary",
      prefs: { quietHours: null },
      now: "2026-12-13T16:30:00.000Z", // 23:30 HCM
      tz: "Asia/Ho_Chi_Minh",
      expected: { send: true },
    },
  ])("$label", ({ group, prefs, now, tz, expected }) => {
    expect(shouldSend(prefs, group, new Date(now), tz)).toEqual(expected);
  });

  it("resolveNotificationPrefs applies defaults and preserves explicit null quietHours", () => {
    expect(resolveNotificationPrefs(undefined)).toEqual(DEFAULT_NOTIFICATION_PREFS);
    expect(resolveNotificationPrefs({ voluntary: false })).toEqual({
      ...DEFAULT_NOTIFICATION_PREFS,
      voluntary: false,
    });
    expect(resolveNotificationPrefs({ quietHours: null })).toEqual({
      ...DEFAULT_NOTIFICATION_PREFS,
      quietHours: null,
    });
  });
});
