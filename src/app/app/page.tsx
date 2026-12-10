import type { Metadata } from "next";
import { Suspense } from "react";
import { Shell } from "@/components/life-os/shell";

export const metadata: Metadata = {
  title: "Dashboard",
  robots: {
    index: false,
    follow: false,
  },
};

export default function AppPage() {
  return (
    <Suspense fallback={<div className="flex h-screen items-center justify-center bg-background" />}>
      <Shell />
    </Suspense>
  );
}
