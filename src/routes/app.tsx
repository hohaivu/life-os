import { createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/life-os/shell";

export const Route = createFileRoute("/app")({
  ssr: false,
  head: () => ({
    meta: [{ title: "Dashboard | Life OS" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  pendingComponent: () => (
    <div className="flex h-screen items-center justify-center bg-background" />
  ),
  component: AppPage,
});

function AppPage() {
  return <Shell />;
}
