// Shared, config-agnostic display helpers used by both the full event modal
// (EventModal.svelte) and the lightweight hover preview (EventHoverCard.svelte),
// plus exact-duplicate collapsing for the timeline pills. Kept pure (no rune /
// config imports) so they stay trivially testable.
import type { DateFormat, DisplayEvent, FindReplaceRule, Grouping, Locale, TimeFormat, Timezone } from './types';
import { formatMonth, formatRange, formatTime, formatTzAbbrev, formatTzCity, formatWeekday, endDayInclusive, offsetMinutes, resolveLocalTz, zonedParts, zonedDateProxy } from './format';
import { MS_PER_DAY } from './time';
import { placeGrouper, placeKey, type BandGrouping } from './place';
import { durationInUnits } from './rules';

// One-line label for a find/replace rule (filter). Matte rules (no replace) show
// just the match text; a replacement shows "find ⧽ replace", with '(blank)' when
// the replacement clears the match. Shared verbatim by the filter editor, the
// event card's matched-filters list, and the import dialog so they read alike.
// A filter's length, short: 42 days → "6W", 60 → "2M", 10 → "10D".
function durationLabel(days: number): string {
  const { count, unit } = durationInUnits(days);
  return count + (unit === 'months' ? 'M' : unit === 'weeks' ? 'W' : 'D');
}

export function filterRulePreview(rule: Pick<FindReplaceRule, 'find' | 'replace' | 'duration'>): string {
  const find = rule.find.trim() || '(any)';
  const length = rule.duration ? ` · ${rule.duration.than === 'shorter' ? '<' : '>'} ${durationLabel(rule.duration.days)}` : '';
  if (rule.replace === undefined) return find + length;
  const replace = rule.replace.trim();
  return `${find} ⧽ ${replace || '(blank)'}${length}`;
}

export type EventDateInfo = {
  date: string;
  time: string;
  duration: string;
  // Localized weekday name(s): a single day (e.g. "Monday") or, for a multi-day
  // event, the inclusive start–end pair (e.g. "Monday — Thursday"). multiDay
  // mirrors formatRange's same-day test so the weekday tracks the numeric date.
  weekday: string;
  multiDay: boolean;
};

/**
 * The "HH:MM — HH:MM" line for a timed event. For a merged consecutive-day run
 * whose members differ in start (or end) time, the varying side renders as a
 * "earliest/latest" range, e.g. `10:00/10:30 — 15:00/16:00`; sides that don't
 * vary (and every non-merged event) show a single time. Empty for all-day.
 */
export function formatEventTimeLabel(
  ev: Pick<DisplayEvent, 'start' | 'end' | 'allDay' | 'spanStartRange' | 'spanEndRange'>,
  timeFormat: TimeFormat,
  timezone: string,
): string {
  if (ev.allDay) return '';
  const side = (single: Date, range: [Date, Date] | undefined): string => {
    if (!range) return formatTime(single, timeFormat, timezone);
    const lo = formatTime(range[0], timeFormat, timezone);
    const hi = formatTime(range[1], timeFormat, timezone);
    return lo === hi ? lo : `${lo}/${hi}`;
  };
  return `${side(ev.start, ev.spanStartRange)} — ${side(ev.end, ev.spanEndRange)}`;
}

/**
 * The event's own zone (its calendar's), for the event card's second time
 * line: `20:00 — 21:00 JST · Tokyo, JP` for a timed event (`… JST +1D · …`
 * when that puts it on another day), or just `JST · Tokyo, JP` for an all-day
 * one. Empty for an unknown zone, or one that reads the same as the display
 * zone at the event. A zone without a place (UTC, `Etc/GMT+5`) names itself
 * once, and an all-day event in one says nothing: its days are the same days
 * everywhere.
 */
export function formatEventOwnZone(
  ev: Pick<DisplayEvent, 'start' | 'end' | 'allDay' | 'spanStartRange' | 'spanEndRange'>,
  ownTz: string | null | undefined,
  displayTz: Timezone,
  timeFormat: TimeFormat,
): string {
  if (!ownTz) return '';
  const shown = displayTz === 'local' ? resolveLocalTz() : displayTz;
  const own = offsetMinutes(ownTz, ev.start);
  const disp = offsetMinutes(shown, ev.start);
  if (own == null || disp == null || own === disp) return '';
  const abbrev = formatTzAbbrev(ownTz, ev.start);
  const city = /^(UTC|GMT|Etc\/)/i.test(ownTz) ? '' : formatTzCity(ownTz);
  const place = city && city !== abbrev ? ` · ${city}` : '';
  if (ev.allDay) return place ? `${abbrev}${place}` : '';
  const a = zonedParts(ev.start, ownTz);
  const b = zonedParts(ev.start, shown);
  const dayDiff = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(b.y, b.m - 1, b.d)) / MS_PER_DAY);
  const shift = dayDiff > 0 ? ` +${dayDiff}D` : dayDiff < 0 ? ` −${-dayDiff}D` : '';
  return `${formatEventTimeLabel(ev, timeFormat, ownTz)} ${abbrev}${shift}${place}`;
}

/** Human date / time / duration lines for an event, in the given formats. */
export function formatEventDateInfo(
  ev: Pick<DisplayEvent, 'start' | 'end' | 'allDay' | 'spanDays' | 'spanStartRange' | 'spanEndRange'>,
  dateFormat: DateFormat,
  locale: Locale,
  timeFormat: TimeFormat,
  timezone: string,
): EventDateInfo {
  // Timed events show their date in the display timezone (so it matches the time);
  // all-day events keep their timezone-agnostic UTC date.
  const sD = ev.allDay ? ev.start : zonedDateProxy(ev.start, timezone);
  const eD = ev.allDay ? ev.end : zonedDateProxy(ev.end, timezone);
  const date = formatRange(sD, eD, dateFormat, locale);
  const last = endDayInclusive(sD, eD);
  const multiDay =
    sD.getUTCFullYear() !== last.getUTCFullYear() ||
    sD.getUTCMonth() !== last.getUTCMonth() ||
    sD.getUTCDate() !== last.getUTCDate();
  const weekday = multiDay
    ? `${formatWeekday(sD, locale)} — ${formatWeekday(last, locale)}`
    : formatWeekday(sD, locale);
  if (ev.allDay) {
    const days = Math.round((ev.end.getTime() - ev.start.getTime()) / 86_400_000);
    return { date, time: '', duration: days > 1 ? `${days} days` : '', weekday, multiDay };
  }
  const time = formatEventTimeLabel(ev, timeFormat, timezone);
  // A merged consecutive-day run keeps its shared daily time above, but its
  // raw start→end span is many days, so report the day count instead of an
  // (enormous) hour total.
  if (ev.spanDays && ev.spanDays > 1) {
    return { date, time, duration: `${ev.spanDays} days`, weekday, multiDay };
  }
  const totalMins = Math.round((ev.end.getTime() - ev.start.getTime()) / 60_000);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  let duration = '';
  if (h > 0 && m > 0) duration = `${h}h ${m}m`;
  else if (h > 0) duration = `${h}h`;
  else if (m > 0) duration = `${m}m`;
  return { date, time, duration, weekday, multiDay };
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Schemes safe to place in an href. Event URLs can originate from attacker-chosen
// data — a crafted share link's inline `url` (share.ts) or an imported .ics —
// so a `javascript:` / `data:` / `vbscript:` value must never reach an anchor
// where a click would run it in the app origin.
const SAFE_URL_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

/**
 * Return `url` only if it carries a safe scheme (http/https/mailto), else
 * undefined. A scheme-relative or path-relative value (no scheme) is treated as
 * unsafe here since these links always point off-app. Used to gate every
 * `href={…}` that renders an event-derived URL.
 */
export function safeHref(url: string | undefined | null): string | undefined {
  if (typeof url !== 'string') return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  try {
    // A base makes relative inputs parse; they then resolve to the base's
    // scheme (http-example.invalid) and are rejected below, while an explicit
    // dangerous scheme (javascript:) parses to that scheme and is caught.
    const parsed = new URL(trimmed, 'http://example.invalid');
    if (!SAFE_URL_SCHEMES.has(parsed.protocol)) return undefined;
    // Reject inputs that only parsed because of the base (i.e. had no scheme of
    // their own) — we only trust explicit off-app links.
    if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

/**
 * Shorten a URL for display where it isn't clickable (the hover preview): keep
 * the scheme + host (through the TLD/port) and only a few characters of the
 * path/query/hash, then an ellipsis. A bare domain or short tail is left as-is.
 */
export function abbreviateUrl(url: string, tail = 5): string {
  const m = /^(https?:\/\/[^/?#]+)(.*)$/.exec(url);
  if (!m) return url;
  const base = m[1]!;
  const rest = m[2]!;
  if (rest.length <= tail + 1) return url;
  return base + rest.slice(0, tail) + '…';
}

// A bare http(s) address in text, and the punctuation its end sheds (a
// sentence's full stop, a closing bracket) — shared by linkifyText and
// textHasUrl so the card's "already in the description" check links alike.
const URL_IN_TEXT = /https?:\/\/[^\s<>"]+/g;
const URL_TAIL = /[.,;:!?)\]'"]+$/;
const URL_TAIL_ONLY = /^[.,;:!?)\]'"]*$/;

/**
 * Whether `text` writes `url` as one of its own links (the same address
 * `linkifyText` would link, not just a longer one that starts with it).
 */
export function textHasUrl(text: string, url: string): boolean {
  for (const m of text.matchAll(URL_IN_TEXT)) {
    // The address itself, plus at most the punctuation linkifyText trims off
    // its end — so one that ends in its own `)` still counts.
    if (m[0].startsWith(url) && URL_TAIL_ONLY.test(m[0].slice(url.length))) return true;
  }
  return false;
}

/**
 * Escape text and turn bare http(s) URLs into anchors (opens in a new tab). With
 * `abbreviate`, the anchor's visible text is shortened (`abbreviateUrl`) while
 * the href stays the full URL — for the non-interactive hover card.
 */
export function linkifyText(text: string, opts?: { abbreviate?: boolean }): string {
  const URL_RE = new RegExp(URL_IN_TEXT);
  let result = '';
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = URL_RE.exec(text)) !== null) {
    result += escapeHtml(text.slice(last, m.index));
    const url = m[0].replace(URL_TAIL, '');
    // The regex only matches http(s) URLs, but route through safeHref so the
    // "only safe schemes become anchors" guarantee is single-sourced; an
    // unexpected match is emitted as plain escaped text instead of a link.
    const safe = safeHref(url);
    if (!safe) {
      result += escapeHtml(url);
    } else {
      const shown = opts?.abbreviate ? abbreviateUrl(safe) : safe;
      result += `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(shown)}</a>`;
    }
    last = m.index + url.length;
  }
  result += escapeHtml(text.slice(last));
  return result;
}

/**
 * Collapse exact-duplicate events — same displayTitle and identical start/end —
 * into a single representative carrying `dupCount` (the group size) and, when
 * collapsed, `dupMembers` (every copy, representative first) so the modal can
 * page between them. Order is preserved by first occurrence; distinct instances
 * (different day/time) are untouched. Used to stop repeating / re-imported
 * events piling into an unreadable stack of pills.
 */
export function dedupeDisplayEvents(events: DisplayEvent[]): DisplayEvent[] {
  const byKey = new Map<string, DisplayEvent>();
  const out: DisplayEvent[] = [];
  for (const ev of events) {
    const key = `${ev.displayTitle}\u0000${ev.start.getTime()}\u0000${ev.end.getTime()}`;
    const rep = byKey.get(key);
    if (rep) {
      rep.dupCount = (rep.dupCount ?? 1) + 1;
      // Keep every collapsed copy (e.g. the same event carried by another feed)
      // so the modal can page between them. The representative is member 0.
      (rep.dupMembers ??= [rep]).push(ev);
      continue;
    }
    // Fresh copy so we never mutate dupCount onto the caller's event object.
    const copy: DisplayEvent = { ...ev, dupCount: 1 };
    byKey.set(key, copy);
    out.push(copy);
  }
  return out;
}

/**
 * What two titles must share to count as "the same" event when combining:
 * case, accents, punctuation and spacing are ignored, so "Art Athina",
 * "ART ATHINA" and "Art-Athina:" match, while different words don't. A title with
 * no letter or digit ("🎉") is its own key.
 */
export function titleKey(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim() || title.trim();
}

/**
 * The calendar days an event covers, as UTC midnights [first, last]: an
 * all-day event's own (UTC) days, a timed one's days in the display zone. The
 * end is exclusive, so an event ending at midnight stays on its last day.
 */
export function eventDays(ev: DisplayEvent, timezone: Timezone): [number, number] {
  const dayOf = (d: Date): number => {
    const z = ev.allDay ? d : zonedDateProxy(d, timezone);
    return Date.UTC(z.getUTCFullYear(), z.getUTCMonth(), z.getUTCDate());
  };
  const first = dayOf(ev.start);
  const last = Math.max(first, dayOf(new Date(ev.end.getTime() - 1)));
  return [first, last];
}

/** A day or run of days, short: "5 Nov", "5—9 Nov", "30 Nov—2 Dec". */
export function formatDaySpan(firstMs: number, lastMs: number, locale: Locale): string {
  const a = new Date(firstMs);
  const b = new Date(lastMs);
  const am = formatMonth(a, locale, 'short');
  if (lastMs <= firstMs) return `${a.getUTCDate()} ${am}`;
  if (a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()) {
    return `${a.getUTCDate()}—${b.getUTCDate()} ${am}`;
  }
  return `${a.getUTCDate()} ${am}—${b.getUTCDate()} ${formatMonth(b, locale, 'short')}`;
}

// A short event (timed, under this long) groups by the text before a
// separator in its title, so "Fair: setup" and "Fair (day 2)" join "Fair".
export const SHORT_EVENT_MS = 4 * 60 * 60 * 1000;
// The first separator: a colon (not one inside a time like 10:30), a bar, an
// opening parenthesis, or a dash with spaces on both sides (a hyphen inside a
// word isn't one).
const TITLE_SEPARATOR = /\s*(?:(?<!\d):|:(?!\d)|\||\(|\s[-–—]\s)/u;

/**
 * The title an event combines under: for a short timed event whose title has
 * a separator, the part before it (when that holds a letter — "10:30 Talk"
 * doesn't group by "10"); otherwise the whole title. `key` compares (titleKey),
 * `label` is that part as written.
 */
export function groupTitle(ev: DisplayEvent): { key: string; label: string } {
  const title = ev.displayTitle;
  if (!ev.allDay && ev.end.getTime() - ev.start.getTime() < SHORT_EVENT_MS) {
    const at = title.search(TITLE_SEPARATOR);
    if (at > 0) {
      const label = title.slice(0, at).trim();
      if (/\p{L}/u.test(label)) return { key: titleKey(label), label };
    }
  }
  return { key: titleKey(title), label: title };
}

/** Whether a calendar's Grouping runs a repeated event's days into one bar. */
export function groupsRepeats(g: Grouping): boolean {
  return g === 'auto' || g === 'repeated';
}
/** Whether it counts similar titles (groupTitle) as one, not only equal ones. */
export function combinesSimilar(g: Grouping): boolean {
  return g === 'auto' || g === 'similar';
}

/** The title an event combines under for its calendar's Grouping; `null` when
 *  it never combines ('separate'). */
export function combineTitle(ev: DisplayEvent, g: Grouping): { key: string; label: string } | null {
  if (g === 'separate') return null;
  return combinesSimilar(g) ? groupTitle(ev) : { key: titleKey(ev.displayTitle), label: ev.displayTitle };
}

/**
 * Items grouped by their event's title in the order each first appears; a
 * title seen once is a group of one, and so is every item whose calendar shows
 * events apart. `groupingOf` gives each item's calendar Grouping (default
 * 'auto': similar titles, and short events sharing what comes before a
 * separator). `label` is the first item's.
 */
export function groupByTitle<T>(
  items: T[],
  eventOf: (item: T) => DisplayEvent,
  groupingOf: (item: T) => Grouping = () => 'auto',
): { key: string; label: string; items: T[] }[] {
  const groups = new Map<string, { key: string; label: string; items: T[] }>();
  let alone = 0;
  for (const item of items) {
    const ev = eventOf(item);
    const t = combineTitle(ev, groupingOf(item));
    if (!t) {
      const key = '\u0001' + alone++;
      groups.set(key, { key, label: ev.displayTitle, items: [item] });
      continue;
    }
    const { key, label } = t;
    const g = groups.get(key);
    if (g) g.items.push(item);
    else groups.set(key, { key, label, items: [item] });
  }
  return [...groups.values()];
}

/**
 * For a row grouped by locale: the same event (title, all-day, start and end)
 * at several locations of one locale becomes one pill, the first copy, which
 * lists the other locations in `alsoAt` and keeps the folded events in
 * `foldedCopies` (so a drag moves them all). The copies aren't duplicates of
 * each other, so `dupCount` (the ×N badge) is left alone. Only different
 * locations fold: an event without one, or a second copy at the same location,
 * keeps its own pill as before. Order is kept.
 */
export function collapseLocaleCopies(events: DisplayEvent[]): DisplayEvent[] {
  const at = new Map<string, number>(); // key → index of its pill in out
  const out: DisplayEvent[] = [];
  const localeOf = placeGrouper(events.map((e) => e.displayLocation), 'locale');
  for (const ev of events) {
    const key = [
      placeKey(localeOf(ev.displayLocation)),
      titleKey(ev.displayTitle),
      ev.allDay ? 1 : 0,
      ev.start.getTime(),
      ev.end.getTime(),
    ].join('\u0000');
    const i = ev.displayLocation.trim() ? at.get(key) : undefined;
    const rep = i === undefined ? undefined : out[i]!;
    const other = ev.displayLocation.trim();
    if (
      rep === undefined ||
      placeKey(rep.displayLocation) === placeKey(other) ||
      rep.alsoAt?.some((a) => placeKey(a) === placeKey(other))
    ) {
      if (i === undefined && other) at.set(key, out.length);
      out.push(ev);
      continue;
    }
    // A fresh copy each time, so the caller's events are never mutated.
    out[i!] = {
      ...rep,
      alsoAt: [...(rep.alsoAt ?? []), other],
      foldedCopies: [...(rep.foldedCopies ?? []), ev],
    };
  }
  return out;
}

// Two daily instances count as "the same" for merging if their start and end
// clock times land within this many minutes of the run's anchor.
const MERGE_TOLERANCE_MIN = 60;

type MergeInfo = {
  ev: DisplayEvent;
  idx: number; // original position, for stable first-occurrence output order
  day: number; // calendar-day ordinal (UTC for all-day, zoned for timed)
  startMin: number; // minute-of-day (unused for all-day)
  endMin: number;
};

type MergeRun = {
  anchor: MergeInfo;
  lastDay: number;
  dayCount: number;
  members: DisplayEvent[]; // the individual per-day events, in encounter order
  infos: MergeInfo[]; // the same members with their input index
  endMs: number; // latest member end, as epoch ms
  endDate: Date; // the Date behind endMs
  // Clock-time extremes across members (min/max minute-of-day) plus the member
  // Date behind each, so a merged pill can show a "10:00/10:30 — …" range.
  startLoMin: number;
  startHiMin: number;
  startLoDate: Date;
  startHiDate: Date;
  endLoMin: number;
  endHiMin: number;
  endLoDate: Date;
  endHiDate: Date;
};

/**
 * Collapse runs of the *same* event repeating on consecutive calendar days into
 * a single representative spanning the run — used to draw one continuous bar
 * instead of a staircase of per-day pills on the horizontal zooms (1W renders
 * through WeekGrid and is intentionally left untouched).
 *
 * "The same" means identical `displayTitle` and — for timed events — start and
 * end clock times within ±1 hour of the run's anchor; all-day repeats match
 * on title alone. Days must be strictly consecutive (a gap starts a new run),
 * and same-title instances at different times of day stay in separate runs.
 *
 * The merged representative is a fresh copy of the run's first day carrying
 * `spanDays` (the number of days) and an `end` extended to the run's last day,
 * so downstream layout (`durationDays * pxPerDay`) sizes it as one wide bar.
 * Single-day instances pass through untouched. Input is never mutated. The
 * result is deterministically start-sorted so the lane layout and every
 * focus/keyboard-nav list index the same events in the same order.
 */
export function mergeConsecutiveDays(
  events: DisplayEvent[],
  timezone: Timezone,
  // Only merge days in the same band of a row split by venue or by locale
  // (`placeGrouper`), where a run across two bands must stay two bars, one in
  // each. true = 'venue'.
  byBand: boolean | BandGrouping = false,
  // Similar titles (groupTitle) run together; false = only equal ones (titleKey).
  similar = true,
): DisplayEvent[] {
  const band: BandGrouping | null = byBand === true ? 'venue' : byBand || null;
  if (events.length <= 1) return events;

  const infoOf = (ev: DisplayEvent, idx: number): MergeInfo => {
    if (ev.allDay) {
      // All-day values are stored on UTC midnights; the UTC day ordinal is the
      // stable calendar day (matching the all-day-is-UTC convention elsewhere).
      return { ev, idx, day: Math.floor(ev.start.getTime() / MS_PER_DAY), startMin: 0, endMin: 0 };
    }
    const sp = zonedParts(ev.start, timezone);
    const ep = zonedParts(ev.end, timezone);
    return {
      ev,
      idx,
      day: Date.UTC(sp.y, sp.m - 1, sp.d) / MS_PER_DAY,
      startMin: sp.minutes,
      endMin: ep.minutes,
    };
  };

  // Group by title (groupTitle: similar titles, and short events sharing what
  // precedes a separator, count as one) + all-day flag; each group is split into consecutive-day runs
  // whose clock times match the run anchor within tolerance.
  const groups = new Map<string, MergeInfo[]>();
  const bandOf = band ? placeGrouper(events.map((e) => e.displayLocation), band) : null;
  events.forEach((ev, idx) => {
    const key =
      `${similar ? groupTitle(ev).key : titleKey(ev.displayTitle)}\u0000${ev.allDay ? 1 : 0}` +
      (bandOf ? `\u0000${placeKey(bandOf(ev.displayLocation))}` : '');
    const arr = groups.get(key);
    if (arr) arr.push(infoOf(ev, idx));
    else groups.set(key, [infoOf(ev, idx)]);
  });

  const out: { ev: DisplayEvent; idx: number }[] = [];
  for (const infos of groups.values()) {
    infos.sort((a, b) => a.day - b.day || a.idx - b.idx);
    const runs: MergeRun[] = [];
    for (const info of infos) {
      // Find an open run this instance extends (next day) or duplicates (same
      // day) whose anchor clock times are within tolerance.
      let matched: MergeRun | undefined;
      for (const run of runs) {
        if (info.day !== run.lastDay && info.day !== run.lastDay + 1) continue;
        const timeMatch =
          info.ev.allDay ||
          (Math.abs(info.startMin - run.anchor.startMin) <= MERGE_TOLERANCE_MIN &&
            Math.abs(info.endMin - run.anchor.endMin) <= MERGE_TOLERANCE_MIN);
        if (!timeMatch) continue;
        matched = run;
        break;
      }
      if (matched) {
        if (info.day === matched.lastDay + 1) matched.dayCount += 1;
        matched.lastDay = info.day;
        matched.members.push(info.ev);
        matched.infos.push(info);
        const endMs = info.ev.end.getTime();
        if (endMs > matched.endMs) {
          matched.endMs = endMs;
          matched.endDate = info.ev.end;
        }
        if (info.startMin < matched.startLoMin) {
          matched.startLoMin = info.startMin;
          matched.startLoDate = info.ev.start;
        }
        if (info.startMin > matched.startHiMin) {
          matched.startHiMin = info.startMin;
          matched.startHiDate = info.ev.start;
        }
        if (info.endMin < matched.endLoMin) {
          matched.endLoMin = info.endMin;
          matched.endLoDate = info.ev.end;
        }
        if (info.endMin > matched.endHiMin) {
          matched.endHiMin = info.endMin;
          matched.endHiDate = info.ev.end;
        }
      } else {
        runs.push({
          anchor: info,
          lastDay: info.day,
          dayCount: 1,
          members: [info.ev],
          infos: [info],
          endMs: info.ev.end.getTime(),
          endDate: info.ev.end,
          startLoMin: info.startMin,
          startHiMin: info.startMin,
          startLoDate: info.ev.start,
          startHiDate: info.ev.start,
          endLoMin: info.endMin,
          endHiMin: info.endMin,
          endLoDate: info.ev.end,
          endHiDate: info.ev.end,
        });
      }
    }
    for (const run of runs) {
      if (run.dayCount <= 1) {
        // Same-day repeats with no neighbouring day aren't a run: keep each.
        for (const m of run.infos) out.push({ ev: m.ev, idx: m.idx });
      } else {
        const merged: DisplayEvent = {
          ...run.anchor.ev,
          end: run.endDate,
          spanDays: run.dayCount,
          spanMembers: run.members,
        };
        // Days joined by what precedes a separator ("Fair: setup", "Fair:
        // talks") are titled by that shared part; each day keeps its own.
        const own = titleKey(run.anchor.ev.displayTitle);
        if (run.members.some((m) => titleKey(m.displayTitle) !== own)) {
          merged.displayTitle = groupTitle(run.anchor.ev).label;
        }
        // Surface a start/end clock-time range only on the side(s) that vary.
        if (run.startLoMin !== run.startHiMin) merged.spanStartRange = [run.startLoDate, run.startHiDate];
        if (run.endLoMin !== run.endHiMin) merged.spanEndRange = [run.endLoDate, run.endHiDate];
        out.push({ ev: merged, idx: run.anchor.idx });
      }
    }
  }

  // Return in a deterministic start-then-uid order, independent of input order,
  // so every caller (the lane layout and every focus/keyboard-nav list) agrees
  // on the same ordering — including ties at the same instant.
  out.sort((a, b) => byStartThenUid(a.ev, b.ev));
  return out.map((o) => o.ev);
}

/**
 * Every event a pill stands for: itself, the days of its run (`spanMembers`),
 * the copies folded in from a locale's other locations (`foldedCopies`, on the
 * pill or on any day of the run) and the duplicates it collapsed
 * (`dupMembers`). A pill carries only its first event's uid, so anything that
 * looks a raw event up among pills — a search hit, a card opened from the tray —
 * has to ask this rather than compare uids.
 */
export function pillUids(ev: DisplayEvent): string[] {
  if (!ev.spanMembers && !ev.foldedCopies && !ev.dupMembers) return [ev.uid];
  const out = new Set<string>([ev.uid]);
  const add = (e: DisplayEvent): void => {
    out.add(e.uid);
    for (const c of e.foldedCopies ?? []) out.add(c.uid);
  };
  add(ev);
  for (const m of ev.spanMembers ?? []) add(m);
  for (const m of ev.dupMembers ?? []) add(m);
  return [...out];
}

/** Whether the pill stands for an event with this uid (see pillUids). */
export function pillHolds(ev: DisplayEvent, uid: string): boolean {
  return ev.uid === uid || ((!!ev.spanMembers || !!ev.foldedCopies || !!ev.dupMembers) && pillUids(ev).includes(uid));
}

/** Whether the pill stands for any of these uids (a search's hits). */
export function pillHoldsAny(ev: DisplayEvent, uids: ReadonlySet<string>): boolean {
  if (uids.size === 0) return false;
  if (uids.has(ev.uid)) return true;
  if (!ev.spanMembers && !ev.foldedCopies && !ev.dupMembers) return false;
  return pillUids(ev).some((u) => uids.has(u));
}

function byStartThenUid(a: DisplayEvent, b: DisplayEvent): number {
  return a.start.getTime() - b.start.getTime() || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0);
}

/** The same start-then-uid order mergeConsecutiveDays returns, for a row that
 *  doesn't run its days together. A new array; the input is left alone. */
export function sortForDisplay(events: DisplayEvent[]): DisplayEvent[] {
  return [...events].sort(byStartThenUid);
}

/**
 * An event title as drawn in `--title-font`: without the emoji-presentation
 * selector (U+FE0F), which makes browsers reach for the platform's colour emoji
 * over the title face's monochrome Noto Emoji. Display only — the stored and
 * copied title keep it.
 */
export function titleGlyphs(title: string): string {
  return title.includes('\uFE0F') ? title.replace(/\uFE0F/g, '') : title;
}

export type GlyphRun = { text: string; emoji: boolean };

// An emoji with its modifiers, ZWJ joins and tag characters; a flag's two
// regional indicators. ©, ® and ™ are text: the title face draws them.
const EMOJI_RUN =
  /(?![©®™])(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\p{Emoji_Modifier}|️|\p{Regional_Indicator}|[\u{E0020}-\u{E007F}]|‍\p{Extended_Pictographic})*/gu;

/**
 * Splits a name (already through `titleGlyphs`) into emoji and text runs, so
 * a render site can size its emoji apart from its letters — the calendar
 * names' `font-size-adjust` would otherwise shrink them by the emoji face's
 * tall x-height.
 */
export function emojiRuns(text: string): GlyphRun[] {
  const runs: GlyphRun[] = [];
  let last = 0;
  for (const m of text.matchAll(EMOJI_RUN)) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), emoji: false });
    runs.push({ text: m[0], emoji: true });
    last = m.index + m[0].length;
  }
  if (last < text.length) runs.push({ text: text.slice(last), emoji: false });
  return runs;
}
