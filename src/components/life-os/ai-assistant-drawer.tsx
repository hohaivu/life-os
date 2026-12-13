"use client";

import { useEffect, useRef, useState } from "react";
import { useLifeOS } from "@/store/life-os";
import { useAiChatHistory, useSendAiMessage, type AgentMessageItem } from "@/lib/hooks";
import { Icon } from "./icon";
import { PendingActionCard } from "./pending-actions-panel";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { notify } from "@/lib/toast";
import { getErrorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { fmtDate } from "@/lib/dates";

const QUICK_PROMPTS = [
  "Xếp lịch hôm nay",
  "Hôm nay mệt, dời việc trễ",
  "Bẻ nhỏ mục tiêu mới",
  "Vừa chi 80k cà phê",
] as const;

export function AiAssistantDrawer() {
  const { aiDrawerOpen, aiDrawerPrefill, setAiDrawerOpen, clearAiDrawerPrefill } = useLifeOS();
  const { data, isLoading } = useAiChatHistory("web-main");
  const sendMessage = useSendAiMessage();
  const [input, setInput] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const effectiveInput = aiDrawerPrefill ?? input;

  const messages: AgentMessageItem[] = data?.messages || [];
  const pendingActions = data?.pendingActions || [];

  useEffect(() => {
    if (aiDrawerOpen && endRef.current) {
      endRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [aiDrawerOpen, messages.length, pendingActions.length, sendMessage.isPending]);

  async function handleSend(textOverride?: string) {
    const text = (textOverride ?? effectiveInput).trim();
    if (!text || sendMessage.isPending) return;
    if (!textOverride) {
      if (aiDrawerPrefill !== null) clearAiDrawerPrefill();
      setInput("");
    }
    try {
      await sendMessage.mutateAsync({ message: text, threadId: "web-main" });
    } catch (err) {
      notify.error(getErrorMessage(err, "AI không phản hồi được"));
    }
  }

  return (
    <Sheet open={aiDrawerOpen} onOpenChange={setAiDrawerOpen}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b border-border/60 bg-gradient-to-r from-emerald-500/10 via-teal-500/5 to-transparent px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-sm">
              <Icon name="Sparkles" className="h-4.5 w-4.5" />
            </span>
            <div>
              <SheetTitle className="text-base">AI Trợ lý</SheetTitle>
              <SheetDescription className="text-xs">
                Xếp lịch, dời việc trễ, chia nhỏ mục tiêu &amp; ghi nhận chi tiêu
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>

        {/* Quick-prompt chips */}
        <div className="flex flex-wrap gap-1.5 border-b border-border/50 bg-muted/20 px-4 py-2.5">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={sendMessage.isPending}
              onClick={() => handleSend(prompt)}
              className="rounded-full border border-border/60 bg-background px-2.5 py-1 text-[11px] font-medium text-foreground/85 transition-colors hover:border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-700 disabled:opacity-50 dark:hover:text-emerald-300"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Message feed + inline HITL proposals */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="skeleton h-14 w-3/4 rounded-xl bg-muted/40" />
              ))}
            </div>
          ) : messages.length === 0 && pendingActions.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center py-12 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
                <Icon name="Bot" className="h-6 w-6" />
              </div>
              <p className="text-sm font-semibold">Sẵn sàng hỗ trợ bạn</p>
              <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                Chọn một gợi ý nhanh bên trên hoặc nhắn yêu cầu bằng tiếng Việt hay tiếng Anh.
              </p>
            </div>
          ) : (
            <>
              {messages.map((msg) => {
                const isUser = msg.role === "user";
                const toolCalls = Array.isArray(msg.toolCalls) ? msg.toolCalls : [];
                return (
                  <div
                    key={msg.id}
                    className={cn("flex flex-col gap-1", isUser ? "items-end" : "items-start")}
                  >
                    <div
                      className={cn(
                        "max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed",
                        isUser
                          ? "bg-emerald-600 text-white"
                          : "border border-border/60 bg-card text-foreground",
                      )}
                    >
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                      {toolCalls.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1 border-t border-border/40 pt-1.5">
                          {toolCalls.map((tc, i) => (
                            <span
                              key={`${tc.name}-${i}`}
                              className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                            >
                              <Icon name="Wrench" className="h-2.5 w-2.5" />
                              {tc.name}
                              {tc.summary ? `: ${tc.summary}` : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="px-1 text-[10px] text-muted-foreground">
                      {fmtDate(msg.createdAt, "HH:mm")}
                    </span>
                  </div>
                );
              })}

              {pendingActions.length > 0 && (
                <div className="space-y-2 pt-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                    Đề xuất cần bạn duyệt ({pendingActions.length})
                  </p>
                  {pendingActions.map((action) => (
                    <PendingActionCard key={action.id} action={action} compact />
                  ))}
                </div>
              )}

              {sendMessage.isPending && (
                <div className="flex items-center gap-2 rounded-2xl border border-border/60 bg-card px-3.5 py-2.5 text-xs text-muted-foreground w-fit">
                  <Icon name="Loader2" className="h-3.5 w-3.5 animate-spin text-emerald-500" />
                  <span>AI đang xử lý…</span>
                </div>
              )}
              <div ref={endRef} />
            </>
          )}
        </div>

        {/* Input box */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="border-t border-border/60 bg-background p-3"
        >
          <div className="flex items-end gap-2">
            <Textarea
              rows={2}
              value={effectiveInput}
              onChange={(e) => {
                if (aiDrawerPrefill !== null) clearAiDrawerPrefill();
                setInput(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Nhắn cho AI Trợ lý… (Enter để gửi)"
              className="min-h-[44px] max-h-28 resize-none text-sm"
            />
            <Button
              type="submit"
              size="icon"
              disabled={!effectiveInput.trim() || sendMessage.isPending}
              className="h-10 w-10 shrink-0 bg-emerald-600 text-white hover:bg-emerald-700"
              aria-label="Send message"
            >
              <Icon
                name={sendMessage.isPending ? "Loader2" : "Send"}
                className={cn("h-4 w-4", sendMessage.isPending && "animate-spin")}
              />
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
