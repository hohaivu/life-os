"use client";

import { useEffect } from "react";
import { usePreferences, useStats } from "@/lib/hooks";
import { shouldSend } from "@/lib/notification-policy";

export function NotificationManager() {
  const { data: stats } = useStats();
  const { data: prefs, isPending: isPrefsPending } = usePreferences();

  useEffect(() => {
    // Request notification permission on first load
    if ("Notification" in window && Notification.permission === "default") {
      // Don't auto-request — wait for user action
    }
  }, []);

  useEffect(() => {
    if (!stats || isPrefsPending) return;
    if (!("Notification" in window) || Notification.permission !== "granted") return;

    const dueToday = stats.tasksToday || 0;

    // Only notify once per session per condition
    const notified = sessionStorage.getItem("lifeos-notified");
    if (notified) return;

    const timezone =
      prefs?.timezone?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const gate = shouldSend(prefs?.notifications, "voluntary", new Date(), timezone);
    if (!gate.send) return;

    if (dueToday > 0) {
      new Notification("📋 Tasks due today", {
        body: `You have ${dueToday} task${dueToday > 1 ? "s" : ""} due today.`,
        icon: "/logo.svg",
        tag: "due-today",
      });
      sessionStorage.setItem("lifeos-notified", "1");
    }
  }, [stats, prefs, isPrefsPending]);

  return null;
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  const result = await Notification.requestPermission();
  return result === "granted";
}

export function sendNotification(title: string, body: string) {
  if ("Notification" in window && Notification.permission === "granted") {
    new Notification(title, { body, icon: "/logo.svg" });
  }
}
