import type { Cadence, Post } from "./types.js";

/**
 * Override each post's date so the batch publishes on a regular cadence.
 *
 * Posts are sorted by their original date (in the chosen order), then
 * assigned new dates by stepping forward from `startDate` and landing on
 * each allowed day-of-week in turn. The first post gets the first allowed
 * day on or after startDate.
 *
 * `<wp:status>` is recomputed downstream based on the new date relative
 * to "now": past → publish, future → future. Explicit `draft: true` from
 * frontmatter stays a draft (status field is preserved if it's "draft").
 */
export function applyCadence(posts: Post[], cadence: Cadence): Post[] {
  const startDate = parseIsoDate(cadence.startDate);
  if (!startDate) {
    throw new Error(
      `cadence.startDate must be YYYY-MM-DD (got "${cadence.startDate}")`,
    );
  }
  const allowedDays = normaliseDaysOfWeek(cadence.daysOfWeek);
  const [hour, minute] = parseTimeOfDay(cadence.timeOfDay ?? "09:00");
  const order = cadence.order ?? "oldest-first";

  // Sort a copy — don't mutate the caller's array.
  let sorted: Post[];
  if (order === "as-provided") {
    sorted = [...posts];
  } else {
    sorted = [...posts].sort((a, b) => {
      const diff = a.meta.date.getTime() - b.meta.date.getTime();
      return order === "oldest-first" ? diff : -diff;
    });
  }

  const dates = scheduleDates(
    startDate,
    allowedDays,
    hour,
    minute,
    sorted.length,
  );
  const now = Date.now();

  return sorted.map((post, i) => {
    const newDate = dates[i]!;
    // Preserve explicit drafts; otherwise recompute publish vs future.
    const status: Post["meta"]["status"] =
      post.meta.status === "draft"
        ? "draft"
        : newDate.getTime() > now
          ? "future"
          : "publish";
    return {
      ...post,
      meta: { ...post.meta, date: newDate, status },
    };
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Compute the sequence of cadence dates that would be assigned for a given
 * batch size, without touching any posts. The web UI uses this for the
 * "Preview" line under the cadence form.
 *
 * Throws on invalid cadence — the caller should catch and show a hint.
 */
export function previewCadenceDates(
  cadence: Cadence,
  count: number,
): Date[] {
  if (count <= 0) return [];
  const startDate = parseIsoDate(cadence.startDate);
  if (!startDate) {
    throw new Error(`startDate must be YYYY-MM-DD (got "${cadence.startDate}")`);
  }
  const allowedDays = normaliseDaysOfWeek(cadence.daysOfWeek);
  const [hour, minute] = parseTimeOfDay(cadence.timeOfDay ?? "09:00");
  return scheduleDates(startDate, allowedDays, hour, minute, count);
}

function scheduleDates(
  start: Date,
  allowedDays: Set<number>,
  hour: number,
  minute: number,
  count: number,
): Date[] {
  const out: Date[] = [];
  // Iterate day-by-day from `start`, picking allowed days.
  const cursor = new Date(
    Date.UTC(
      start.getUTCFullYear(),
      start.getUTCMonth(),
      start.getUTCDate(),
      hour,
      minute,
      0,
    ),
  );
  let safety = 0;
  while (out.length < count) {
    if (allowedDays.has(cursor.getUTCDay())) {
      out.push(new Date(cursor.getTime()));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (++safety > 100_000) {
      throw new Error("cadence: ran past 100k days without filling the schedule");
    }
  }
  return out;
}

function parseIsoDate(s: string): Date | undefined {
  const m = s.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return undefined;
  return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
}

function parseTimeOfDay(s: string): [number, number] {
  const m = s.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) throw new Error(`cadence.timeOfDay must be HH:MM (got "${s}")`);
  const h = +m[1]!;
  const mm = +m[2]!;
  if (h < 0 || h > 23 || mm < 0 || mm > 59) {
    throw new Error(`cadence.timeOfDay out of range (got "${s}")`);
  }
  return [h, mm];
}

const DAY_ALIASES: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

export function normaliseDaysOfWeek(
  input: Array<string | number> | undefined,
): Set<number> {
  if (!input || input.length === 0) {
    // Daily cadence.
    return new Set([0, 1, 2, 3, 4, 5, 6]);
  }
  const out = new Set<number>();
  for (const raw of input) {
    if (typeof raw === "number") {
      if (raw < 0 || raw > 6 || !Number.isInteger(raw)) {
        throw new Error(`cadence.daysOfWeek: invalid day number ${raw}`);
      }
      out.add(raw);
      continue;
    }
    if (typeof raw === "string") {
      const key = raw.trim().toLowerCase();
      const day = DAY_ALIASES[key];
      if (day === undefined) {
        throw new Error(`cadence.daysOfWeek: unknown day "${raw}"`);
      }
      out.add(day);
      continue;
    }
    throw new Error(`cadence.daysOfWeek: invalid entry ${JSON.stringify(raw)}`);
  }
  if (out.size === 0) {
    throw new Error("cadence.daysOfWeek: at least one day must be selected");
  }
  return out;
}
