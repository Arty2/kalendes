import { untrack } from 'svelte';
import { config, events, ui } from './state.svelte';
import { fetchAndParseFeed, FeedCancelled } from './ics';
import { MAX_FEED_NAME, saveEventsCache } from './storage';
import { isValidTimezone } from './recurrence';
import { guessTimezoneFromName } from './tz-guess';
import { calNameFromIcs } from './scratchpad';
import { isUntitledName } from './feed-form';
import { noteFeedRange, takePrefetched } from './feed-prefetch';
import type { CalendarFeed } from './types';

export type FeedRange = { start: Date; end: Date };

// A request that never settles (a stalled mobile connection, which the proxy's
// own 10s limit can't see, or a stuck parse worker) would hold the pass open
// forever, and every later refresh joins it — so nothing, not even a newly
// added feed, would load again. The limit covers download and parse together.
export const FEED_FETCH_TIMEOUT_MS = 30_000;

let lastRefreshMs = 0;
let inFlight: Promise<void> | null = null;
// A pass waiting behind the one in flight: its range, and the feeds it
// covers (null: all of them).
let queued: { range: FeedRange; only: Set<string> | null } | null = null;

// When the last refresh pass started (0 = never), for the interval/focus/
// reconnect throttles.
export function lastFeedRefreshMs(): number {
  return lastRefreshMs;
}

function remoteFeeds(): CalendarFeed[] {
  return config.feeds.filter((f) => f.source.kind !== 'scratchpad' && !f.hidden);
}

// Refresh every visible remote feed. Each feed lands in `events` as soon as it
// resolves, so one slow calendar never holds the others back; `ui.loadingFeeds`
// says which are still in flight.
//
// Calls that arrive mid-refresh join it and queue ONE follow-up pass with the
// newest range, rather than fetching every feed twice in parallel. The load
// $effect in App.svelte tracks what this reads synchronously, so the feed list
// and sources are read up front on every call — including a joining one — or
// the effect would stop re-running on feed edits.
//
// `only` limits the pass to those feed ids (a change that affects some feeds,
// such as the Fetch calendars mode); a limited pass doesn't count as a full
// refresh for the interval/focus throttles.
export function loadAllFeeds(range: FeedRange, only?: ReadonlySet<string>): Promise<void> {
  // Skip network refresh while offline; cached events stay shown. A reconnect
  // effect re-runs this once back online if the refresh interval has elapsed.
  // Sources are read first even offline, so the load effect still tracks them.
  for (const feed of remoteFeeds()) $state.snapshot(feed.source);
  noteFeedRange(range);
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve();
  const want = only ? new Set(only) : null;
  if (inFlight) {
    // Join the queued pass: the newest range, the union of the feeds asked for.
    const merged = queued == null ? want : queued.only && want ? new Set([...queued.only, ...want]) : null;
    queued = { range, only: merged };
    return inFlight;
  }
  inFlight = (async () => {
    let next: { range: FeedRange; only: Set<string> | null } | null = { range, only: want };
    while (next) {
      queued = null;
      await refreshPass(next.range, next.only);
      next = queued;
    }
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function refreshPass(range: FeedRange, only: Set<string> | null): Promise<void> {
  if (only == null) lastRefreshMs = Date.now();
  ui.loading = true;
  ui.error = null;
  try {
    const feeds = only ? remoteFeeds().filter((f) => only.has(f.id)) : remoteFeeds();
    await Promise.all(feeds.map((feed) => refreshFeed(feed, range)));
    pruneRemovedFeeds();
    saveEventsCache(events.byFeed, events.tzByFeed, events.lastSuccessAt, ui.feedErrors, events.validators);
  } finally {
    ui.loading = false;
  }
}

// Drop what a deleted URL feed left behind — including a fetch that finished
// after its deletion — so the persisted cache doesn't carry it forever. Hidden
// feeds keep theirs; local lanes live in the scratchpad store, not here.
function pruneRemovedFeeds(): void {
  const live = new Set(config.feeds.map((f) => f.id));
  const gone = (id: string): boolean => !live.has(id) && !id.startsWith('scratchpad:');
  untrack(() => {
    for (const map of [events.byFeed, events.tzByFeed, events.rawTextByFeed, events.lastSuccessAt, events.validators, ui.feedErrors]) {
      for (const id of Object.keys(map)) if (gone(id)) delete map[id];
    }
  });
}

// Each feed's in-flight request, so a source change can cancel it.
const feedAborts = new Map<string, AbortController>();

async function withTimeout<T>(feedId: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctrl = new AbortController();
  feedAborts.set(feedId, ctrl);
  const timer = setTimeout(
    () => ctrl.abort(new Error('Feed request timed out')),
    FEED_FETCH_TIMEOUT_MS,
  );
  try {
    return await run(ctrl.signal);
  } finally {
    clearTimeout(timer);
    if (feedAborts.get(feedId) === ctrl) feedAborts.delete(feedId);
  }
}

const sourceKey = (feed: CalendarFeed): string => JSON.stringify($state.snapshot(feed.source));

// A feed now points somewhere else (URL edited, or an import / reset gave its id
// a new source): cancel its request and drop everything held for the old source
// — events, validators (whose ETag / body hash would let the new server answer
// 304 over the old events), raw text, zone, error — in the persisted cache too,
// so a reload (offline, say) doesn't bring them back.
export function forgetFeedData(...feedIds: string[]): void {
  if (feedIds.length === 0) return;
  untrack(() => {
    for (const id of feedIds) {
      feedAborts.get(id)?.abort(new FeedCancelled());
      for (const map of [events.byFeed, events.tzByFeed, events.rawTextByFeed, events.lastSuccessAt, events.validators, ui.feedErrors]) {
        delete map[id];
      }
    }
    saveEventsCache(events.byFeed, events.tzByFeed, events.lastSuccessAt, ui.feedErrors, events.validators);
  });
}

// Between two feed lists: forget every id whose source changed (one cache
// write for all of them), and cancel the requests of ids that are gone — the
// pass would otherwise wait on them before loading what replaced them.
// pruneRemovedFeeds drops the data gone ids left once the pass ends.
export function forgetChangedFeeds(before: readonly CalendarFeed[], after: readonly CalendarFeed[]): void {
  const now = new Map(after.map((f) => [f.id, sourceKey(f)]));
  const changed: string[] = [];
  for (const f of before) {
    const next = now.get(f.id);
    if (next === undefined) feedAborts.get(f.id)?.abort(new FeedCancelled());
    else if (next !== sourceKey(f)) changed.push(f.id);
  }
  forgetFeedData(...changed);
}

// Note the name a feed gives itself (`feedName`, written only when it changes),
// and give it to a calendar still called "Untitled N".
function adoptFeedName(id: string, text: string): void {
  const target = untrack(() => config.feeds.find((f) => f.id === id));
  if (!target) return;
  const name = calNameFromIcs(text)?.slice(0, MAX_FEED_NAME);
  if (name) {
    if (target.feedName !== name) target.feedName = name;
    if (isUntitledName(target.name)) target.name = name;
  } else if (target.feedName !== undefined) {
    delete target.feedName;
  }
}

async function refreshFeed(feed: CalendarFeed, range: FeedRange): Promise<void> {
  ui.loadingFeeds[feed.id] = true;
  // The feed's URL can be edited while this fetch is out: its answer (events,
  // validators, an error) belongs to the old source and must not land.
  // Looked up by id: an import or reset replaces the feed objects themselves.
  const fetchedKey = sourceKey(feed);
  const stale = (): boolean =>
    untrack(() => {
      const now = config.feeds.find((f) => f.id === feed.id);
      return !now || sourceKey(now) !== fetchedKey;
    });
  try {
    // Revalidate with the stored ETag/Last-Modified only while we still hold
    // the feed's parsed events — on 304 they are what stays shown. Read
    // `events` via untrack so the load effect doesn't re-run on this
    // function's own writes to it.
    const validators = untrack(() =>
      events.byFeed[feed.id] !== undefined ? events.validators[feed.id] : undefined,
    );
    const mode = untrack(() => config.feedFetch);
    // A calendar just added may have been fetched and parsed while its form was
    // open (feed-prefetch.ts): its first load takes that instead of starting over.
    const prefetched = untrack(() => events.byFeed[feed.id]) === undefined ? takePrefetched(feed.source, mode) : null;
    const outcome = await withTimeout(feed.id, (signal) =>
      fetchAndParseFeed(feed.source, range.start, range.end, {
        validators,
        signal,
        feedId: feed.id,
        mode,
        prefetched,
      }),
    );
    if (stale()) return;
    if (outcome.kind === 'not-modified') {
      events.lastSuccessAt[feed.id] = Date.now();
      delete ui.feedErrors[feed.id];
      return;
    }
    if (outcome.kind === 'unchanged') {
      // Body identical to the last parse — keep the events (and their array
      // identity, so nothing downstream recomputes); refresh the rest.
      adoptFeedName(feed.id, outcome.text);
      events.rawTextByFeed[feed.id] = outcome.text;
      events.validators[feed.id] = outcome.validators;
      events.lastSuccessAt[feed.id] = Date.now();
      delete ui.feedErrors[feed.id];
      return;
    }
    const parsed = outcome.result;
    adoptFeedName(feed.id, outcome.text);
    events.byFeed[feed.id] = parsed.events;
    events.rawTextByFeed[feed.id] = outcome.text;
    if (outcome.validators) events.validators[feed.id] = outcome.validators;
    else delete events.validators[feed.id];
    // A zone Intl doesn't know (Outlook's Windows names) is no zone.
    const named = isValidTimezone(parsed.timezone) ? parsed.timezone : null;
    const fromFeed = named !== 'UTC' ? named : null;
    const detectedTz = fromFeed ?? guessTimezoneFromName(feed.name) ?? named;
    if (detectedTz) events.tzByFeed[feed.id] = detectedTz;
    else delete events.tzByFeed[feed.id];
    events.lastSuccessAt[feed.id] = Date.now();
    delete ui.feedErrors[feed.id];
  } catch (err) {
    if (stale()) return;
    console.error('Failed to load feed', feed.id, err);
    const hadPrior = (untrack(() => events.byFeed[feed.id])?.length ?? 0) > 0;
    if (!hadPrior) events.byFeed[feed.id] = [];
    ui.feedErrors[feed.id] = (err as Error).message ?? String(err);
  } finally {
    delete ui.loadingFeeds[feed.id];
  }
}
