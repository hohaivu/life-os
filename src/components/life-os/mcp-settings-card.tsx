"use client";

import { useState, useSyncExternalStore } from "react";
import {
  useApiTokens,
  useCreateApiToken,
  useRevokeApiToken,
  type ApiTokenSummary,
} from "@/lib/hooks";
import { fmtDate } from "@/lib/dates";
import { notify } from "@/lib/toast";
import { Icon } from "./icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

function subscribeOrigin() {
  return () => {};
}

function getOriginSnapshot(): string {
  return typeof window !== "undefined" ? window.location.origin : "";
}

function copyText(text: string, label: string) {
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    navigator.clipboard.writeText(text).then(
      () => notify.success(`Copied ${label}`),
      () => notify.error("Copy failed"),
    );
  } else {
    notify.error("Clipboard unavailable");
  }
}

export function McpSettingsCard() {
  const origin = useSyncExternalStore(subscribeOrigin, getOriginSnapshot, () => "");
  const mcpUrl = origin ? `${origin}/api/mcp` : "/api/mcp";

  const { data, isLoading } = useApiTokens();
  const createToken = useCreateApiToken();
  const revokeToken = useRevokeApiToken();

  const [tokenName, setTokenName] = useState("");
  const [tokenScope, setTokenScope] = useState<ApiTokenSummary["scope"]>("full");
  const [createdToken, setCreatedToken] = useState<{
    name: string;
    rawToken: string;
  } | null>(null);

  const tokens: ApiTokenSummary[] = data?.tokens ?? [];
  const activeTokens = tokens.filter((t) => !t.revokedAt);
  const revokedTokens = tokens.filter((t) => !!t.revokedAt);

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = tokenName.trim();
    if (!trimmed) {
      notify.error("Enter a token name");
      return;
    }
    createToken.mutate(
      { name: trimmed, scope: tokenScope },
      {
        onSuccess: (res) => {
          setCreatedToken({ name: res.token.name, rawToken: res.rawToken });
          setTokenName("");
          setTokenScope("full");
          notify.success("API token created");
        },
        onError: (err: Error) => {
          const message = err instanceof Error ? err.message : "Failed to create token";
          notify.error(message);
        },
      },
    );
  }

  function handleRevoke(token: ApiTokenSummary) {
    revokeToken.mutate(token.id, {
      onSuccess: () => {
        notify.success(`Revoked token "${token.name}"`);
      },
      onError: (err: Error) => {
        const message = err instanceof Error ? err.message : "Failed to revoke token";
        notify.error(message);
      },
    });
  }

  const mcpJson = createdToken
    ? JSON.stringify(
        {
          mcpServers: {
            "life-os": {
              url: mcpUrl,
              headers: {
                Authorization: `Bearer ${createdToken.rawToken}`,
              },
            },
          },
        },
        null,
        2,
      )
    : "";

  return (
    <div className="rounded-xl border border-border/50 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-500">
            <Icon name="Bot" className="h-4 w-4" />
          </span>
          <div>
            <p className="text-sm font-medium">MCP Server (OpenBot / AI Agents)</p>
            <p className="text-[11px] text-muted-foreground">
              Streamable HTTP MCP endpoint for OpenBot and external AI agents
            </p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
          Ready · {activeTokens.length} active
        </span>
      </div>

      <div className="mt-3 space-y-3 border-t border-border/40 pt-3">
        {/* Endpoint URL */}
        <div className="space-y-1">
          <p className="text-[11px] font-medium text-muted-foreground">Endpoint URL</p>
          <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-[11px]">
            <span className="truncate font-mono text-muted-foreground">{mcpUrl}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 shrink-0 px-2 text-[10px]"
              onClick={() => copyText(mcpUrl, "MCP Endpoint URL")}
            >
              Copy
            </Button>
          </div>
        </div>

        {/* Create Token Form */}
        <form onSubmit={handleCreate} className="flex flex-wrap items-center gap-2">
          <Input
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="e.g. OpenBot Desktop"
            maxLength={80}
            className="h-8 flex-1 min-w-[180px] text-xs"
            disabled={createToken.isPending}
          />
          <Select
            value={tokenScope}
            onValueChange={(v) => setTokenScope(v as ApiTokenSummary["scope"])}
            disabled={createToken.isPending}
          >
            <SelectTrigger className="h-8 w-[130px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="full">Full access</SelectItem>
              <SelectItem value="read">Read only</SelectItem>
            </SelectContent>
          </Select>
          <Button
            type="submit"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            disabled={createToken.isPending || !tokenName.trim()}
          >
            <Icon
              name={createToken.isPending ? "Loader2" : "Plus"}
              className={`h-3.5 w-3.5 ${createToken.isPending ? "animate-spin" : ""}`}
            />
            Create Token
          </Button>
        </form>

        {/* One-time reveal banner */}
        {createdToken && (
          <div className="space-y-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
                <Icon name="AlertTriangle" className="h-4 w-4 shrink-0" />
                <span>Copy your token now — it is shown only once ({createdToken.name})</span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[10px]"
                onClick={() => setCreatedToken(null)}
              >
                Dismiss
              </Button>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-md border border-border/50 bg-background/80 px-2.5 py-1.5">
              <code className="truncate font-mono text-[11px]">{createdToken.rawToken}</code>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 shrink-0 px-2 text-[10px]"
                onClick={() => copyText(createdToken.rawToken, "Token")}
              >
                Copy Token
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 text-[11px]"
                onClick={() =>
                  copyText(`Authorization: Bearer ${createdToken.rawToken}`, "Authorization header")
                }
              >
                <Icon name="Copy" className="h-3 w-3" />
                Copy Header
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1.5 text-[11px]"
                onClick={() => copyText(mcpJson, "MCP JSON")}
              >
                <Icon name="Code" className="h-3 w-3" />
                Copy MCP JSON
              </Button>
            </div>
          </div>
        )}

        {/* Active Tokens */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium text-muted-foreground">
            Active Tokens ({activeTokens.length})
          </p>
          {isLoading ? (
            <p className="text-[11px] text-muted-foreground">Loading tokens…</p>
          ) : activeTokens.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border/50 px-3 py-2 text-[11px] text-muted-foreground">
              No active tokens yet. Create one above to connect OpenBot or an MCP client.
            </p>
          ) : (
            <div className="space-y-1.5">
              {activeTokens.map((token) => (
                <div
                  key={token.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/40 px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <p className="truncate font-medium">{token.name}</p>
                      {token.scope === "read" && (
                        <Badge variant="outline" className="shrink-0 text-[10px]">
                          Read only
                        </Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Created {fmtDate(token.createdAt, "MMM d, yyyy")} · Last used{" "}
                      {token.lastUsedAt ? fmtDate(token.lastUsedAt, "MMM d, HH:mm") : "Never"}
                    </p>
                  </div>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={revokeToken.isPending}
                        className="h-7 px-2.5 text-[11px] text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
                      >
                        Revoke
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Revoke API token?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This will immediately disconnect any client using &ldquo;{token.name}
                          &rdquo;. This action cannot be undone.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => handleRevoke(token)}
                          className="bg-rose-500 hover:bg-rose-600"
                        >
                          Revoke token
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Revoked Tokens */}
        {revokedTokens.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-medium text-muted-foreground">
              Revoked ({revokedTokens.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {revokedTokens.map((token) => (
                <span
                  key={token.id}
                  className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[10px] text-muted-foreground line-through"
                  title={
                    token.revokedAt
                      ? `Revoked ${fmtDate(token.revokedAt, "MMM d, yyyy HH:mm")}`
                      : "Revoked"
                  }
                >
                  {token.name}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* OpenBot Quick Setup Guide */}
        <div className="rounded-lg border border-border/40 bg-muted/20 p-3 text-[11px] text-muted-foreground">
          <p className="mb-1.5 font-medium text-foreground">
            OpenBot (<span className="font-mono">openbot.run</span>) Quick Setup
          </p>
          <ol className="space-y-1">
            <li>1. Open OpenBot Settings → MCP Servers</li>
            <li>2. Choose Connect custom MCP</li>
            <li>
              3. Paste Endpoint URL (<code className="rounded bg-muted px-1">{mcpUrl}</code>) and{" "}
              <code className="rounded bg-muted px-1">Authorization: Bearer &lt;token&gt;</code>
            </li>
            <li>4. Click Test &amp; Save</li>
          </ol>
          <p className="mt-2 text-[10px]">
            Security note: Proposal actions stay Human-in-the-Loop and require your confirmation in
            Life OS or Slack before applying changes.
          </p>
        </div>
      </div>
    </div>
  );
}
