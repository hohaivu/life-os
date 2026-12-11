"use client";

import * as Icons from "lucide-react";
import { createElement } from "react";
import { cn } from "@/lib/utils";

interface IconProps extends Icons.LucideProps {
  name: string;
  fallback?: string;
}

/** Lucide icons are forwardRef exotic components (objects with a `render` fn) or plain function components. */
function isIconComponent(candidate: unknown): candidate is Icons.LucideIcon {
  if (typeof candidate === "function") return true;
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    "render" in candidate &&
    typeof (candidate as Record<string, unknown>).render === "function"
  );
}

const ICON_MAP: Record<string, Icons.LucideIcon> = {};
for (const [key, value] of Object.entries(Icons)) {
  if (isIconComponent(value)) {
    ICON_MAP[key] = value;
  }
}

export function Icon({ name, fallback = "Circle", className, ...rest }: IconProps) {
  const IconComponent = ICON_MAP[name] ?? ICON_MAP[fallback] ?? Icons.Circle;
  return createElement(IconComponent, { className: cn("h-4 w-4", className), ...rest });
}
