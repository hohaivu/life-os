"use client";

import { useRef, useState } from "react";
import {
  useReviews,
  useCreateReview,
  useDeleteReview,
  usePreferences,
  useUpdatePreferences,
} from "@/lib/hooks";
import { Icon } from "../icon";
import { PageHeader, SectionCard, EmptyState } from "../layout";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { REVIEW_PROMPTS } from "@/lib/constants";
import { fmtDate } from "@/lib/dates";
import { notify } from "@/lib/toast";
import { motion, AnimatePresence } from "framer-motion";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import type { ReviewDTO } from "@/types/life-os";

type ReviewTab = "daily" | "weekly";

const MOOD_LABELS = ["", "Low", "Meh", "Okay", "Good", "Great"];
const ENERGY_LABELS = ["", "Drained", "Low", "Steady", "Strong", "Charged"];
const FIELD_LABEL = "mb-2 block text-xs font-medium text-muted-foreground";

function weekOf(review: ReviewDTO) {
  return `Week of ${fmtDate(review.weekStart ?? review.date, "d MMM")}`;
}

function reviewTitle(review: ReviewDTO) {
  return review.type === "weekly"
    ? `Weekly · ${weekOf(review)}`
    : `Daily · ${fmtDate(review.date, "EEE d MMM")}`;
}

export function ReviewsView() {
  const [tab, setTab] = useState<ReviewTab>("daily");
  // Filter by type on the server, before its 50-row limit.
  const { data, isLoading } = useReviews(tab);
  const [drafting, setDrafting] = useState(false);

  const reviews = data?.reviews || [];
  // Reviews arrive newest first.
  const thisWeek = tab === "weekly" ? reviews[0] : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reviews"
        actions={<Button onClick={() => setDrafting(true)}>New reflection</Button>}
      />

      <Tabs
        value={tab}
        onValueChange={(v) => {
          if (v === "daily" || v === "weekly") setTab(v);
        }}
      >
        <TabsList className="grid w-full max-w-xs grid-cols-2">
          <TabsTrigger value="daily">Daily</TabsTrigger>
          <TabsTrigger value="weekly">Weekly</TabsTrigger>
        </TabsList>

        <TabsContent value={tab} className="mt-6 space-y-4">
          <NorthStarCard />

          {thisWeek?.priorities?.length ? (
            <SectionCard>
              <p className={FIELD_LABEL}>This week · {weekOf(thisWeek)}</p>
              <IntentionList items={thisWeek.priorities} />
            </SectionCard>
          ) : null}

          {drafting ? (
            <ReviewForm type={tab} onDone={() => setDrafting(false)} />
          ) : isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div
                  key={i}
                  className="space-y-2 rounded-2xl border border-border/60 bg-card/40 p-4"
                >
                  <div className="h-4 w-32 skeleton rounded bg-muted/60" />
                  <div className="h-2.5 w-3/4 skeleton rounded bg-muted/40" />
                </div>
              ))}
            </div>
          ) : reviews.length === 0 ? (
            <EmptyState
              icon="NotebookPen"
              title={`No ${tab} reviews yet`}
              description={`Write one short note at the end of the ${tab === "daily" ? "day" : "week"}. Your North Star stays here.`}
              action={{ label: `Start ${tab} reflection`, onClick: () => setDrafting(true) }}
            />
          ) : (
            <div className="space-y-3">
              <p className={FIELD_LABEL}>{tab === "daily" ? "Recent days" : "Past weeks"}</p>
              {reviews.map((r) => (
                <ReviewCard key={r.id} review={r} />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function NorthStarCard() {
  const { data: prefs } = usePreferences();
  const update = useUpdatePreferences();
  // null = viewing; a string = the unsaved edit.
  const [draft, setDraft] = useState<string | null>(null);
  // Set when the editor closes, so the Edit button takes focus when it mounts again.
  const refocusEdit = useRef(false);

  if (!prefs) return null;
  const saved = prefs.northStar;
  const editing = draft !== null || !saved;
  const value = draft ?? "";
  const dirty = value.trim() !== saved;

  function close() {
    refocusEdit.current = true;
    setDraft(null);
  }

  function save() {
    const submitted = value;
    update.mutate(
      { northStar: submitted.trim() },
      {
        // Keep text typed while the save was pending.
        onSuccess: () => {
          refocusEdit.current = true;
          setDraft((d) => (d === submitted ? null : d));
        },
        onError: () =>
          notify.error("Could not save your North Star. Check your connection and try again."),
      },
    );
  }

  return (
    <SectionCard>
      <Label htmlFor="north-star" className={FIELD_LABEL}>
        North Star
      </Label>
      {editing ? (
        <>
          <Textarea
            id="north-star"
            rows={3}
            maxLength={500}
            autoFocus={draft !== null}
            value={value}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="What matters most to you right now?"
          />
          {(saved || dirty) && (
            <div className="mt-2 flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>
                Cancel
              </Button>
              <Button onClick={save} disabled={!dirty || update.isPending}>
                Save
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="whitespace-pre-wrap text-sm">{saved}</p>
          <Button
            ref={(el) => {
              if (el && refocusEdit.current) {
                refocusEdit.current = false;
                el.focus();
              }
            }}
            variant="ghost"
            size="sm"
            className="mt-2 px-0"
            onClick={() => setDraft(saved)}
          >
            Edit
          </Button>
        </>
      )}
    </SectionCard>
  );
}

function ReviewForm({ type, onDone }: { type: ReviewTab; onDone: () => void }) {
  const create = useCreateReview();
  const [wins, setWins] = useState("");
  const [notes, setNotes] = useState("");
  const [intentions, setIntentions] = useState(["", "", ""]);

  const filled = intentions.filter((p) => p.trim());
  const canSave = type === "weekly" ? filled.length > 0 : !!(wins.trim() || notes.trim());

  async function save() {
    await create.mutateAsync({
      type,
      date: new Date().toISOString(),
      status: "completed",
      ...(type === "weekly" ? { priorities: filled } : { wins }),
      notes,
    });
    notify.success(`${type === "daily" ? "Daily" : "Weekly"} reflection saved`);
    onDone();
  }

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <SectionCard>
        <h2 className="text-lg font-semibold">New {type} reflection</h2>
        <div className="mt-4 space-y-4">
          {type === "daily" ? (
            <div>
              <Label htmlFor="review-wins" className={FIELD_LABEL}>
                {REVIEW_PROMPTS.daily.wins}
              </Label>
              <Textarea
                id="review-wins"
                rows={3}
                value={wins}
                onChange={(e) => setWins(e.target.value)}
                placeholder="One thing, however small"
              />
            </div>
          ) : (
            <fieldset className="space-y-4">
              <legend className="sr-only">{REVIEW_PROMPTS.weekly.intentions}</legend>
              {intentions.map((p, i) => (
                <div key={i}>
                  <Label htmlFor={`intention-${i}`} className={FIELD_LABEL}>
                    Intention {i + 1}
                    {i > 0 && " (optional)"}
                  </Label>
                  <Input
                    id={`intention-${i}`}
                    value={p}
                    onChange={(e) =>
                      setIntentions((all) => all.map((v, j) => (j === i ? e.target.value : v)))
                    }
                    placeholder={i === 0 ? "e.g. Finish the reminder flow" : `Intention ${i + 1}`}
                  />
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                Add one to three intentions. At least one is needed to save.
              </p>
            </fieldset>
          )}

          <div>
            <Label htmlFor="review-notes" className={FIELD_LABEL}>
              {REVIEW_PROMPTS[type].notes} (optional)
            </Label>
            <Textarea
              id="review-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Free-form notes"
            />
          </div>

          <div className="flex justify-end gap-2 border-t border-border/60 pt-4">
            <Button variant="ghost" onClick={onDone}>
              Cancel
            </Button>
            <Button onClick={save} disabled={!canSave || create.isPending}>
              Save
            </Button>
          </div>
        </div>
      </SectionCard>
    </motion.div>
  );
}

function ReviewCard({ review }: { review: ReviewDTO }) {
  const del = useDeleteReview();
  const [expanded, setExpanded] = useState(false);
  const priorities = review.priorities ?? [];
  const summary = review.wins || priorities.join(" · ") || review.notes;
  const moodLabel = review.mood ? MOOD_LABELS[review.mood] : "";
  const energyLabel = review.energy ? ENERGY_LABELS[review.energy] : "";
  const moodLine = [moodLabel && `Mood ${moodLabel}`, energyLabel && `Energy ${energyLabel}`]
    .filter(Boolean)
    .join(" · ");
  // Challenges, learnings, gratitude, mood and energy only exist on legacy reviews.
  const blocks: [string, string | null][] = [
    ["Challenges", review.challenges],
    ["Learnings", review.learnings],
    ["Gratitude", review.gratitude],
    ["Notes", review.notes],
  ];

  return (
    <motion.div layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
      <SectionCard className="overflow-hidden">
        <button
          onClick={() => setExpanded((e) => !e)}
          aria-expanded={expanded}
          className="flex w-full items-center gap-3 text-left"
        >
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-medium">{reviewTitle(review)}</h3>
            {!expanded && summary && (
              <p className="line-clamp-1 text-sm text-muted-foreground">{summary}</p>
            )}
          </div>
          <Icon
            name={expanded ? "ChevronUp" : "ChevronDown"}
            className="h-4 w-4 text-muted-foreground"
          />
        </button>

        <AnimatePresence>
          {expanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="mt-4 space-y-4 border-t border-border/60 pt-4">
                {review.wins && <TextBlock label="Wins" text={review.wins} />}
                {priorities.length > 0 && (
                  <div>
                    <p className={FIELD_LABEL}>Intentions</p>
                    <IntentionList items={priorities} />
                  </div>
                )}
                {blocks.map(
                  ([label, text]) => text && <TextBlock key={label} label={label} text={text} />,
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">{moodLine}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    onClick={() => {
                      del.mutate(review.id);
                      notify.success("Deleted");
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </SectionCard>
    </motion.div>
  );
}

function TextBlock({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <p className={FIELD_LABEL}>{label}</p>
      <p className="whitespace-pre-wrap text-sm">{text}</p>
    </div>
  );
}

function IntentionList({ items }: { items: string[] }) {
  return (
    <ol className="ml-5 list-decimal space-y-1 text-sm">
      {items.map((p, i) => (
        <li key={i}>{p}</li>
      ))}
    </ol>
  );
}
