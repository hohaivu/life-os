"use client";

import { useId } from "react";
import { useItems } from "@/lib/hooks";
import { useLifeOS } from "@/store/life-os";
import { Icon } from "./icon";
import { motion } from "framer-motion";
import { DEFAULT_CONTACT_CADENCE_DAYS, RELATIONSHIP_CADENCE_DAYS } from "@/lib/constants";

export function FollowUpDue({ domainId }: { domainId?: string }) {
  const { data } = useItems({
    type: "contact",
    status: "active,done",
    ...(domainId ? { domain: domainId } : {}),
  });
  const { openItemDetail, openItemEditor } = useLifeOS();

  const contacts = (data?.items || [])
    .map((c) => {
      const lastContact = c.metadata?.lastContact ? new Date(c.metadata.lastContact) : null;
      const cadence =
        RELATIONSHIP_CADENCE_DAYS[c.metadata?.relationship?.toLowerCase() ?? ""] ||
        DEFAULT_CONTACT_CADENCE_DAYS;
      const daysSince = lastContact
        ? Math.floor((Date.now() - lastContact.getTime()) / 86400000)
        : null;
      const isDue = daysSince === null || daysSince >= cadence;
      return { ...c, lastContact, cadence, daysSince, isDue };
    })
    .sort((a, b) => {
      if (a.daysSince === null && b.daysSince === null) return 0;
      if (a.daysSince === null) return -1;
      if (b.daysSince === null) return 1;
      return b.daysSince - a.daysSince;
    });

  const reachOutHeadingId = useId();
  const comingUpHeadingId = useId();
  const dueContacts = contacts.filter((c) => c.isDue);
  const visibleDue = dueContacts.slice(0, 4);
  const upcoming = contacts.filter((c) => !c.isDue).slice(0, 2);

  if (contacts.length === 0) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        className="rounded-2xl border border-dashed border-border/60 bg-card/30 p-4"
      >
        <div className="flex items-center gap-2 mb-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600">
            <Icon name="Users" className="h-3.5 w-3.5" />
          </span>
          <h3 className="text-sm font-semibold">Stay connected</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          Add contacts to get gentle reminders when it's time to reach out.
        </p>
        <button
          onClick={() => openItemEditor({ type: "contact", ...(domainId ? { domainId } : {}) })}
          className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-cyan-600 hover:underline"
        >
          <Icon name="Plus" className="h-3 w-3" /> Add a contact
        </button>
      </motion.div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl border border-cyan-500/20 bg-gradient-to-br from-cyan-500/5 to-transparent p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600">
            <Icon name="Users" className="h-3.5 w-3.5" />
          </span>
          <div>
            <h3 className="text-sm font-semibold">Reconnect</h3>
            <p className="text-[10px] text-muted-foreground">
              {dueContacts.length > 0
                ? `${dueContacts.length} ${dueContacts.length === 1 ? "person" : "people"} to reach out to`
                : "You're all caught up"}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-3">
        {visibleDue.length > 0 && (
          <div role="group" aria-labelledby={reachOutHeadingId} className="space-y-2">
            <p id={reachOutHeadingId} className="text-[11px] font-medium text-muted-foreground">
              Reach out
            </p>
            {visibleDue.map((c, i) => (
              <motion.button
                key={c.id}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                onClick={() => openItemDetail(c.id)}
                className="group flex w-full items-center gap-2.5 rounded-lg border border-border/40 bg-background/60 p-2.5 text-left transition-all hover:border-cyan-500/30 hover:bg-background"
              >
                <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground">
                  {c.title
                    .split(" ")
                    .map((w: string) => w[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">{c.title}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {c.metadata?.relationship || "contact"}
                  </p>
                </div>
              </motion.button>
            ))}
          </div>
        )}

        {upcoming.length > 0 && (
          <div role="group" aria-labelledby={comingUpHeadingId} className="space-y-2">
            <p id={comingUpHeadingId} className="text-[11px] font-medium text-muted-foreground">
              Coming up
            </p>
            {upcoming.map((c, i) => (
              <motion.button
                key={c.id}
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: (dueContacts.length + i) * 0.05 }}
                onClick={() => openItemDetail(c.id)}
                className="group flex w-full items-center gap-2.5 rounded-lg p-2.5 text-left transition-all hover:bg-muted/40"
              >
                <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-muted-foreground">
                  {c.title
                    .split(" ")
                    .map((w: string) => w[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium">{c.title}</p>
                  <p className="text-[10px] text-muted-foreground">
                    {c.metadata?.relationship || "contact"}
                  </p>
                </div>
                <Icon
                  name="Clock"
                  className="h-3 w-3 text-muted-foreground/50"
                  aria-hidden="true"
                />
              </motion.button>
            ))}
          </div>
        )}
      </div>
    </motion.div>
  );
}
