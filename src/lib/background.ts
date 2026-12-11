import { waitUntil } from "@vercel/functions";

/**
 * Schedule an async background task that outlives the HTTP response.
 * Uses Vercel's waitUntil on Vercel deployments and a detached error-logged Promise elsewhere.
 */
export function runInBackground(task: () => Promise<void>): void {
  const promise = task().catch((err: unknown) => {
    console.error("[background] Task failed:", err);
  });

  if (process.env.VERCEL) {
    waitUntil(promise);
  }
}
