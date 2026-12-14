"use client";

import { Button } from "@/components/ui/button";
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
import { useUpdateItem } from "@/lib/hooks";
import { notify, toast } from "@/lib/toast";
import { isCommitmentState } from "@/lib/validators";
import type { ItemDTO } from "@/types/life-os";
import { Icon } from "./icon";

/** Lets the owner drop a goal (archive) without blame, and take it back (active). */
export function GoalDropAction({ item }: { item: ItemDTO }) {
  const update = useUpdateItem();

  function save(status: "active" | "archived", successMessage: string) {
    update.mutate(
      // Explicit commitment and completedAt stop the generic PATCH from promoting or clearing them.
      {
        id: item.id,
        status,
        commitment: isCommitmentState(item.commitment) ? item.commitment : undefined,
        completedAt: item.completedAt,
      },
      {
        onSuccess: () => notify.success(successMessage),
        onError: () =>
          toast.error("Chưa lưu được, mục tiêu vẫn như cũ.", {
            action: { label: "Thử lại", onClick: () => save(status, successMessage) },
          }),
      },
    );
  }

  if (item.status === "archived") {
    return (
      <Button
        size="sm"
        variant="outline"
        disabled={update.isPending}
        onClick={() => save("active", "Chào mừng quay lại.")}
        className="gap-1.5"
      >
        <Icon name="RotateCcw" className="h-3.5 w-3.5" />
        Theo đuổi lại
      </Button>
    );
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5">
          <Icon name="Archive" className="h-3.5 w-3.5" />
          Buông mục tiêu này
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Không theo đuổi mục tiêu này nữa?</AlertDialogTitle>
          <AlertDialogDescription>
            Không sao cả. Không xoá gì, muốn quay lại lúc nào cũng được.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Để mình nghĩ thêm</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => save("archived", "Đã buông. Muốn quay lại lúc nào cũng được.")}
          >
            Buông nhẹ
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
