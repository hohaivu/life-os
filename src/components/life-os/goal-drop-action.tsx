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
import { notify } from "@/lib/toast";
import type { ItemDTO } from "@/types/life-os";
import { Icon } from "./icon";

/** Lets the owner drop a goal (archive) without blame, and take it back (active). */
export function GoalDropAction({ item }: { item: ItemDTO }) {
  const update = useUpdateItem();

  if (item.status === "archived") {
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          update.mutate({ id: item.id, status: "active" });
          notify.success("Chào mừng quay lại.");
        }}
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
            onClick={() => {
              update.mutate({ id: item.id, status: "archived" });
              notify.success("Đã buông. Muốn quay lại lúc nào cũng được.");
            }}
          >
            Buông nhẹ
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
