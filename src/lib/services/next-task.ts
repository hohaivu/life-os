import { getDayBoundsInTimezone } from "@/lib/ai/timezone";

export type EnergyLevel = 1 | 2 | 3;
export type TaskIntensity = "normal" | "light";

export type NextTaskCandidate = {
  id: string;
  title: string;
  dueDate: Date | null;
  priority: number;
  energy: number;
  durationMinutes: number | null;
  rescheduleCount: number;
  domain?: string | null;
};

export interface PickMainAndLightOptions {
  todayStart: Date;
  todayEnd: Date;
  energy?: EnergyLevel;
}

export interface PickMainAndLightResult {
  main: NextTaskCandidate | null;
  light: NextTaskCandidate | null;
  intensity: TaskIntensity;
}

export const NEXT_TASK_SELECT = {
  id: true,
  title: true,
  dueDate: true,
  priority: true,
  energy: true,
  durationMinutes: true,
  rescheduleCount: true,
  domain: { select: { key: true } },
} as const;

export interface NextTaskDbRow {
  id: string;
  title: string;
  dueDate: Date | null;
  priority: number;
  energy: number;
  durationMinutes: number | null;
  rescheduleCount: number;
  domain: { key: string } | null;
}

export type NextTaskOrderByClause =
  | { dueDate: { sort: "asc" | "desc"; nulls: "first" | "last" } }
  | { priority: "asc" | "desc" }
  | { id: "asc" | "desc" };

export interface NextTaskDbClient {
  item: {
    findMany(args: {
      where: { type: "task"; status: "active" };
      select: typeof NEXT_TASK_SELECT;
      orderBy: NextTaskOrderByClause[];
      take: number;
    }): Promise<NextTaskDbRow[]>;
  };
}

function dueTimeMs(date: Date | null): number | null {
  if (date === null) return null;
  const ms = date.getTime();
  return Number.isNaN(ms) ? null : ms;
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function hasRealConsequence(task: NextTaskCandidate, todayEndMs: number): boolean {
  const ms = dueTimeMs(task.dueDate);
  return ms !== null && ms <= todayEndMs;
}

function compareMainCandidates(
  a: NextTaskCandidate,
  b: NextTaskCandidate,
  todayEndMs: number,
): number {
  const aHasConsequence = hasRealConsequence(a, todayEndMs);
  const bHasConsequence = hasRealConsequence(b, todayEndMs);
  if (aHasConsequence !== bHasConsequence) {
    return aHasConsequence ? -1 : 1;
  }

  if (a.priority !== b.priority) {
    return b.priority - a.priority;
  }

  const aDue = dueTimeMs(a.dueDate);
  const bDue = dueTimeMs(b.dueDate);
  if (aDue !== bDue) {
    if (aDue === null) return 1;
    if (bDue === null) return -1;
    return aDue - bDue;
  }

  return compareIds(a.id, b.id);
}

function isLightEligible(task: NextTaskCandidate): boolean {
  return (task.durationMinutes !== null && task.durationMinutes <= 15) || task.energy === 1;
}

function compareLightCandidates(a: NextTaskCandidate, b: NextTaskCandidate): number {
  const aDuration = a.durationMinutes ?? Number.POSITIVE_INFINITY;
  const bDuration = b.durationMinutes ?? Number.POSITIVE_INFINITY;
  if (aDuration !== bDuration) {
    return aDuration - bDuration;
  }
  return compareIds(a.id, b.id);
}

/**
 * Deterministically selects at most one main task (real consequence first, then priority desc,
 * dueDate asc nulls last, id asc) and at most one light alternative (smallest duration among
 * remaining tasks with durationMinutes <= 15 or energy === 1). Energy only adjusts intensity.
 */
export function pickMainAndLight(
  tasks: NextTaskCandidate[],
  opts: PickMainAndLightOptions,
): PickMainAndLightResult {
  const intensity: TaskIntensity = opts.energy === 1 ? "light" : "normal";
  if (tasks.length === 0) {
    return { main: null, light: null, intensity };
  }

  const todayEndMs = opts.todayEnd.getTime();
  const ranked = [...tasks].sort((a, b) => compareMainCandidates(a, b, todayEndMs));
  const main = ranked[0] ?? null;
  if (!main) {
    return { main: null, light: null, intensity };
  }

  const lightCandidates = ranked.filter((task) => task.id !== main.id && isLightEligible(task));
  lightCandidates.sort(compareLightCandidates);
  const light = lightCandidates[0] ?? null;

  return { main, light, intensity };
}

/**
 * Loads up to 100 active task candidates from the database along with local day bounds.
 */
export async function loadNextTaskCandidates(
  dbClient: NextTaskDbClient,
  opts: { now?: Date; timezone: string },
): Promise<{
  candidates: NextTaskCandidate[];
  todayStart: Date;
  todayEnd: Date;
  dateKey: string;
}> {
  const {
    dateKey,
    start: todayStart,
    end: todayEnd,
  } = getDayBoundsInTimezone(opts.now ?? new Date(), opts.timezone);

  const rows = await dbClient.item.findMany({
    where: { type: "task", status: "active" },
    select: NEXT_TASK_SELECT,
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { priority: "desc" }, { id: "asc" }],
    take: 100,
  });

  const candidates: NextTaskCandidate[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    dueDate: row.dueDate,
    priority: row.priority,
    energy: row.energy,
    durationMinutes: row.durationMinutes,
    rescheduleCount: row.rescheduleCount,
    domain: row.domain?.key ?? null,
  }));

  return { candidates, todayStart, todayEnd, dateKey };
}
