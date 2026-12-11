"use client";

import { icons, type LucideIcon, type LucideProps } from "lucide-react";
import { createElement } from "react";
import { cn } from "@/lib/utils";

interface IconProps extends LucideProps {
  name: string;
  fallback?: string;
}

const ICON_MAP: Record<string, LucideIcon | undefined> = icons;

export function Icon({ name, fallback = "Circle", className, ...rest }: IconProps) {
  const IconComponent = ICON_MAP[name] ?? ICON_MAP[fallback] ?? icons.Circle;
  return createElement(IconComponent, { className: cn("h-4 w-4", className), ...rest });
}
