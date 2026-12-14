"use client";

import { useState } from "react";
import { ADDRESS_FORM_KEY, type MemorySource } from "@/lib/constants";
import { fmtDate } from "@/lib/dates";
import { useCreateMemory, useDeleteMemory, useMemories, useUpdateMemory } from "@/lib/hooks";
import { notify } from "@/lib/toast";
import type { MemoryDto } from "@/types/life-os";
import { Icon } from "./icon";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

const GROUPS: [MemorySource, string][] = [
  ["explicit", "Bạn đã nói"],
  ["inferred", "AI nhận ra"],
  ["slip_event", "Mẫu khi trượt"],
];

// Categories are free text written by the AI; unknown ones show as-is.
const CATEGORY_LABELS: Record<string, string> = {
  preference: "Sở thích",
  habit: "Thói quen",
  slip_pattern: "Khi trượt",
  energy: "Năng lượng",
  constraint: "Giới hạn",
};

const categoryLabel = (c: string) => CATEGORY_LABELS[c] ?? c;

function metaLine(m: MemoryDto): string {
  const parts = [categoryLabel(m.category)];
  if (m.source === "explicit") {
    parts.push(`nhớ từ ${fmtDate(m.lastObservedAt, "dd/MM")}`);
  } else {
    parts.push(`đã thấy ${m.evidenceCount} lần`);
    if (m.expiresAt) parts.push(`hết hạn ${fmtDate(m.expiresAt, "dd/MM")}`);
  }
  return parts.join(" · ");
}

function onFail(title: string) {
  return (err: Error) => notify.error(title, err.message);
}

function EditActions({
  onCancel,
  onSave,
  disabled,
}: {
  onCancel: () => void;
  onSave: () => void;
  disabled: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button variant="ghost" size="sm" onClick={onCancel}>
        Hủy
      </Button>
      <Button size="sm" onClick={onSave} disabled={disabled}>
        Lưu
      </Button>
    </div>
  );
}

export function MemoryInspectorCard() {
  const { data, isLoading, isError, refetch } = useMemories();
  const createMemory = useCreateMemory();
  const updateMemory = useUpdateMemory();
  const deleteMemory = useDeleteMemory();

  // "address" or a memory id; one editor open at a time.
  const [editing, setEditing] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState("");
  const [draftCategory, setDraftCategory] = useState("");

  const memories = data?.memories ?? [];
  const addressRow = memories.find((m) => m.key === ADDRESS_FORM_KEY);
  const listed = memories.filter((m) => m.key !== ADDRESS_FORM_KEY);
  const saving = createMemory.isPending || updateMemory.isPending;
  const close = () => setEditing(null);

  const saveAddress = () => {
    const value = draftValue.trim();
    const opts = { onSuccess: close, onError: onFail("Chưa lưu được cách xưng hô") };
    if (addressRow) updateMemory.mutate({ id: addressRow.id, value }, opts);
    else createMemory.mutate({ key: ADDRESS_FORM_KEY, category: "preference", value }, opts);
  };

  const saveRow = (id: string) => {
    updateMemory.mutate(
      { id, value: draftValue.trim(), category: draftCategory },
      { onSuccess: close, onError: onFail("Chưa lưu được ghi nhớ") },
    );
  };

  const subtitle = (
    <p className="text-xs text-muted-foreground">
      Những điều AI đang nhớ về bạn. Sửa hoặc xóa nếu sai.
    </p>
  );

  if (isError) {
    return (
      <div className="space-y-4">
        {subtitle}
        <div className="flex flex-col items-center gap-3 py-2">
          <p className="text-sm font-medium">Chưa tải được trí nhớ của AI.</p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Thử lại
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {subtitle}

      {editing === "address" ? (
        <div className="flex flex-wrap items-end gap-3 border-b border-border/60 pb-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="memory-address-form">Cách xưng hô</Label>
            <Input
              id="memory-address-form"
              value={draftValue}
              onChange={(e) => setDraftValue(e.target.value)}
            />
            <p className="text-[11px] text-muted-foreground">
              Ví dụ: mình – bạn, tớ – cậu, em – anh
            </p>
          </div>
          <EditActions
            onCancel={close}
            onSave={saveAddress}
            disabled={saving || !draftValue.trim()}
          />
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-4">
          <div>
            <p className="text-[11px] text-muted-foreground">Cách xưng hô</p>
            <p className="text-sm font-medium">{data?.addressForm}</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            disabled={isLoading}
            onClick={() => {
              setEditing("address");
              setDraftValue(data?.addressForm ?? "");
            }}
          >
            Sửa
          </Button>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-2">
          <Icon name="Loader2" className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      ) : listed.length === 0 ? (
        <p className="py-2 text-center text-xs text-muted-foreground">
          Chưa có ghi nhớ nào. AI sẽ tự ghi khi có đủ quan sát.
        </p>
      ) : (
        GROUPS.map(([source, heading]) => {
          const rows = listed.filter((m) => m.source === source);
          if (rows.length === 0) return null;
          return (
            <section key={source} aria-label={heading}>
              <h4 className="text-[11px] font-semibold text-muted-foreground">{heading}</h4>
              <ul>
                {rows.map((m) =>
                  editing === m.id ? (
                    <li
                      key={m.id}
                      className="flex flex-wrap items-end gap-3 border-b border-border/60 py-3"
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <div className="space-y-1.5">
                          <Label htmlFor={`memory-value-${m.id}`}>Ghi nhớ</Label>
                          <Input
                            id={`memory-value-${m.id}`}
                            value={draftValue}
                            onChange={(e) => setDraftValue(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`memory-category-${m.id}`}>Loại</Label>
                          <Select value={draftCategory} onValueChange={setDraftCategory}>
                            <SelectTrigger id={`memory-category-${m.id}`} className="w-full">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {Object.keys({ ...CATEGORY_LABELS, [m.category]: "" }).map((c) => (
                                <SelectItem key={c} value={c}>
                                  {categoryLabel(c)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Lưu sẽ ghi dấu “Bạn đã xác nhận”. AI sẽ dùng bản này.
                        </p>
                      </div>
                      <EditActions
                        onCancel={close}
                        onSave={() => saveRow(m.id)}
                        disabled={saving || !draftValue.trim()}
                      />
                    </li>
                  ) : (
                    <li
                      key={m.id}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/60 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{m.value}</p>
                        <p className="text-[11px] text-muted-foreground">{metaLine(m)}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {m.inUse ? (
                          <Badge>AI đang dùng</Badge>
                        ) : (
                          <Badge variant="outline" className="bg-muted text-muted-foreground">
                            Chưa dùng — cần thêm quan sát
                          </Badge>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Sửa ${m.value}`}
                          onClick={() => {
                            setEditing(m.id);
                            setDraftValue(m.value);
                            setDraftCategory(m.category);
                          }}
                        >
                          Sửa
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Xóa ${m.value}`}
                              className="text-destructive hover:text-destructive"
                            >
                              Xóa
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Xóa ghi nhớ này?</AlertDialogTitle>
                              <AlertDialogDescription>
                                “{m.value}” sẽ bị xóa. AI không dùng nó nữa.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Hủy</AlertDialogCancel>
                              <AlertDialogAction
                                className={buttonVariants({ variant: "destructive" })}
                                onClick={() =>
                                  deleteMemory.mutate(m.id, {
                                    onError: onFail("Chưa xóa được ghi nhớ"),
                                  })
                                }
                              >
                                Xóa
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </li>
                  ),
                )}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
