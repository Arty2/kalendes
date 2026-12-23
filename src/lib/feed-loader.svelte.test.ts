// @vitest-environment happy-dom
import { flushSync } from 'svelte';
import { config, events, ui } from './state.svelte';
import { loadAllFeeds, lastFeedRefreshMs, FEED_FETCH_TIMEOUT_MS, forgetFeedData, forgetChangedFeeds } from './feed-loader.svelte';
import { fetchAndParseFeed } from './ics';
import type { CalendarFeed, ParsedEvent } from './types';

vi.mock('./ics', async (orig) => ({
  FeedCancelled: (await orig<typeof import('./ics')>()).FeedCancelled,
  fetchAndParseFeed: vi.fn(),
}));
vi.mock('./storage', async (orig) => ({
  ...(await orig<typeof import('./storage')>()),
  saveEventsCache: vi.fn(),
}));

const fetchMock = vi.mocked(fetchAndParseFeed);
const RANGE = { start: new Date('2026-01-01'), end: new Date('2026-12-31') };

function feed(id: string, url: string): CalendarFeed {
  return {
    id, name: id, source: { kind: 'user', url }, collapsed: false, order: 0,
    kind: 'events', category: 'events',
  };
}

function parsed(feedId: string, title: string) {
  const ev: ParsedEvent = {
    uid: feedId + '-1', feedId, title, description: '', descriptionSnippet: '', location: '',
    start: new Date('2026-03-01T10:00:00Z'), end: new Date('2026-03-01T11:00:00Z'), allDay: false,
  };
  return {
    kind: 'parsed' as const,
    result: { events: [ev], timezone: 'Europe/Athens' },
    text: 'BEGIN:VCALENDAR',
    validators: null,
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  fetchMock.mockReset();
  config.feeds = [feed('a', 'https://a.test/a.ics'), feed('b', 'https://b.test/b.ics')];
  for (const id of ['a', 'b']) {
    delete events.byFeed[id];
    delete events.lastSuccessAt[id];
    delete ui.feedErrors[id];
  }
});

describe('loadAllFeeds', () => {
  it('keeps the events (same array) when the feed body is unchanged', async () => {
    fetchMock.mockImplementation(async () => parsed('a', 'Kept'));
    await loadAllFeeds(RANGE);
    const before = events.byFeed.a;
    const validators = { rangeKey: 'k', bodyHash: 'h' };
    fetchMock.mockImplementation(async () => ({ kind: 'unchanged' as const, text: 'BEGIN:VCALENDAR fresh', validators }));
    ui.feedErrors.a = 'old error';
    await loadAllFeeds(RANGE);
    expect(events.byFeed.a).toBe(before);
    expect(events.rawTextByFeed.a).toBe('BEGIN:VCALENDAR fresh');
    expect(events.validators.a).toEqual(validators);
    expect(ui.feedErrors.a).toBeUndefined();
  });

  it('lands each feed as it resolves and tracks which are in flight', async () => {
    const slow = deferred<ReturnType<typeof parsed>>();
    fetchMock.mockImplementation(async (source) =>
      source.kind === 'user' && source.url.includes('a.test') ? parsed('a', 'Fast') : slow.promise,
    );
    const done = loadAllFeeds(RANGE);
    expect(ui.loading).toBe(true);
    expect(ui.loadingFeeds).toEqual({ a: true, b: true });

    await vi.waitFor(() => expect(events.byFeed.a?.[0]?.title).toBe('Fast'));
    expect(ui.loadingFeeds).toEqual({ b: true });
    expect(events.byFeed.b).toBeUndefined();

    slow.resolve(parsed('b', 'Slow'));
    await done;
    expect(events.byFeed.b?.[0]?.title).toBe('Slow');
    expect(ui.loadingFeeds).toEqual({});
    expect(ui.loading).toBe(false);
    expect(lastFeedRefreshMs()).toBeGreaterThan(0);
  });

  it('refreshes only the feeds asked for, without resetting the refresh throttle', async () => {
    fetchMock.mockImplementation(async (source) =>
      parsed(source.kind === 'user' && source.url.includes('a.test') ? 'a' : 'b', 'x'),
    );
    await loadAllFeeds(RANGE);
    const fullAt = lastFeedRefreshMs();
    fetchMock.mockClear();
    await new Promise((r) => setTimeout(r, 5));
    await loadAllFeeds(RANGE, new Set(['b']));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock.mock.calls[0]![0] as { url: string }).url).toContain('b.test');
    expect(lastFeedRefreshMs()).toBe(fullAt);
  });

  it('merges a limited request into a queued full pass', async () => {
    const first = deferred<ReturnType<typeof parsed>>();
    fetchMock.mockImplementationOnce(() => first.promise);
    fetchMock.mockImplementation(async (source) =>
      parsed(source.kind === 'user' && source.url.includes('a.test') ? 'a' : 'b', 'x'),
    );
    const p1 = loadAllFeeds(RANGE);
    void loadAllFeeds(RANGE);
    const p3 = loadAllFeeds(RANGE, new Set(['a']));
    first.resolve(parsed('a', 'x'));
    await Promise.all([p1, p3]);
    // First pass: both feeds; the one queued pass: still both (full wins).
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('joins an in-flight refresh and runs one follow-up pass, not parallel ones', async () => {
    const first = deferred<ReturnType<typeof parsed>>();
    fetchMock.mockImplementationOnce(() => first.promise);
    fetchMock.mockImplementation(async (source) =>
      parsed(source.kind === 'user' && source.url.includes('a.test') ? 'a' : 'b', 'x'),
    );
    const p1 = loadAllFeeds(RANGE);
    const p2 = loadAllFeeds(RANGE);
    const p3 = loadAllFeeds(RANGE);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    first.resolve(parsed('a', 'x'));
    await Promise.all([p1, p2, p3]);
    // One pass of two feeds, then a single queued pass of two more.
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("drops a deleted feed's events, even from a fetch that outlived it", async () => {
    const slow = deferred<ReturnType<typeof parsed>>();
    fetchMock.mockImplementation(async (source) =>
      (source as { url: string }).url.includes('b.test') ? slow.promise : parsed('a', 'A'));
    const done = loadAllFeeds(RANGE);
    config.feeds = config.feeds.filter((f) => f.id !== 'b');
    slow.resolve(parsed('b', 'B'));
    await done;
    expect(events.byFeed.a).toHaveLength(1);
    expect(events.byFeed.b).toBeUndefined();
    expect(events.lastSuccessAt.b).toBeUndefined();
  });

  it('gives up on a request that never settles, so later refreshes still run', async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation((_s, _a, _b, opts) => new Promise((_, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(opts.signal!.reason));
      }));
      const stalled = loadAllFeeds(RANGE);
      await vi.advanceTimersByTimeAsync(FEED_FETCH_TIMEOUT_MS);
      await stalled;
      expect(ui.feedErrors.a).toBe('Feed request timed out');
      fetchMock.mockImplementation(async () => parsed('a', 'Back'));
      await loadAllFeeds(RANGE);
      expect(events.byFeed.a?.[0]?.title).toBe('Back');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps cached events on failure and records the error', async () => {
    events.byFeed.a = parsed('a', 'Cached').result.events;
    fetchMock.mockRejectedValue(new Error('upstream error'));
    await loadAllFeeds(RANGE);
    expect(events.byFeed.a?.[0]?.title).toBe('Cached');
    expect(ui.feedErrors.a).toBe('upstream error');
    expect(events.byFeed.b).toEqual([]);
  });

  it('re-runs its tracking effect when a feed URL changes, even mid-refresh', async () => {
    // Stalls until cancelled, so the test can drain the pass afterwards.
    fetchMock.mockImplementation((_src, _s, _e, opts) =>
      new Promise((_res, rej) => opts?.signal?.addEventListener('abort', () => rej(opts.signal!.reason))),
    );
    let runs = 0;
    const cleanup = $effect.root(() => {
      $effect(() => {
        runs++;
        void loadAllFeeds(RANGE);
      });
    });
    flushSync();
    expect(runs).toBe(1);
    // A second run joins the stalled refresh; it must still track the sources.
    config.feeds[1]!.source = { kind: 'user', url: 'https://b.test/other.ics' };
    flushSync();
    expect(runs).toBe(2);
    config.feeds[1]!.source = { kind: 'user', url: 'https://b.test/third.ics' };
    flushSync();
    expect(runs).toBe(3);
    cleanup();
    // Leave no pass behind for the next test to join.
    fetchMock.mockImplementation(async (src) => parsed(src.kind === 'user' && src.url.includes('a.test') ? 'a' : 'b', 'x'));
    const drained = loadAllFeeds(RANGE);
    forgetFeedData('a');
    forgetFeedData('b');
    await drained;
  });
});

describe('a calendar added without a name', () => {
  const named = (text: string) => async () => ({ ...parsed('a', 'Event'), text });

  it('takes the name its feed declares', async () => {
    config.feeds[0]!.name = 'Untitled 1';
    fetchMock.mockImplementation(named('BEGIN:VCALENDAR\r\nX-WR-CALNAME:Concerts\\, Talks\r\nEND:VCALENDAR'));
    await loadAllFeeds(RANGE, new Set(['a']));
    expect(config.feeds[0]!.name).toBe('Concerts, Talks');
  });

  it('takes it from an unchanged body too (a calendar cached before it was named)', async () => {
    config.feeds[0]!.name = 'Untitled 1';
    const validators = { rangeKey: 'k', bodyHash: 'h' };
    fetchMock.mockImplementation(async () => ({
      kind: 'unchanged' as const, text: 'BEGIN:VCALENDAR\r\nX-WR-CALNAME:Talks\r\nEND:VCALENDAR', validators,
    }));
    await loadAllFeeds(RANGE, new Set(['a']));
    expect(config.feeds[0]!.name).toBe('Talks');
  });

  it('keeps a name the user gave, and a placeholder when the feed has none', async () => {
    config.feeds[0]!.name = 'Mine';
    config.feeds[1]!.name = 'Untitled 2';
    fetchMock.mockImplementation(async (source) =>
      source.kind === 'user' && source.url.includes('a.test')
        ? named('BEGIN:VCALENDAR\r\nX-WR-CALNAME:Concerts\r\nEND:VCALENDAR')()
        : named('BEGIN:VCALENDAR\r\nEND:VCALENDAR')(),
    );
    await loadAllFeeds(RANGE);
    expect(config.feeds.map((f) => f.name)).toEqual(['Mine', 'Untitled 2']);
  });
});

describe("a feed's own name", () => {
  const withName = (name: string | null) => async () => ({
    ...parsed('a', 'Event'),
    text: name ? `BEGIN:VCALENDAR\r\nX-WR-CALNAME:${name}\r\nEND:VCALENDAR` : 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
  });

  it('is noted on the calendar, follows the feed, and never replaces a name given by hand', async () => {
    config.feeds[0]!.name = 'Mine';
    fetchMock.mockImplementation(withName('Concerts'));
    await loadAllFeeds(RANGE, new Set(['a']));
    expect(config.feeds[0]).toMatchObject({ name: 'Mine', feedName: 'Concerts' });
    fetchMock.mockImplementation(withName('Concerts & Talks'));
    await loadAllFeeds(RANGE, new Set(['a']));
    expect(config.feeds[0]).toMatchObject({ name: 'Mine', feedName: 'Concerts & Talks' });
    fetchMock.mockImplementation(withName(null));
    await loadAllFeeds(RANGE, new Set(['a']));
    expect(config.feeds[0]!.feedName).toBeUndefined();
  });
});

describe('a feed whose source changes mid-refresh', () => {
  it('cancels the old request and drops its answer', async () => {
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation((source, _s, _e, opts) => {
      if (source.kind === 'user' && source.url.includes('a.test')) {
        signal = opts?.signal;
        return new Promise((_res, rej) => opts?.signal?.addEventListener('abort', () => rej(opts.signal!.reason)));
      }
      return Promise.resolve(parsed('b', 'B'));
    });
    const done = loadAllFeeds(RANGE);
    config.feeds[0]!.source = { kind: 'user', url: 'https://c.test/c.ics' };
    forgetFeedData('a');
    await done;
    expect(signal?.aborted).toBe(true);
    expect(ui.feedErrors.a).toBeUndefined(); // the cancelled request reports nothing
    expect(events.byFeed.b?.[0]?.title).toBe('B');
  });

  it('ignores an answer for a source an import replaced under the same id', async () => {
    const slow = deferred<ReturnType<typeof parsed>>();
    fetchMock.mockImplementation(async (source) =>
      source.kind === 'user' && source.url.includes('a.test') ? slow.promise : parsed('b', 'B'),
    );
    const done = loadAllFeeds(RANGE);
    config.feeds = [feed('a', 'https://other.test/x.ics'), feed('b', 'https://b.test/b.ics')];
    slow.resolve(parsed('a', 'Old URL'));
    await done;
    expect(events.byFeed.a?.[0]?.title).not.toBe('Old URL');
  });

  it('forgetChangedFeeds clears only ids whose source changed', () => {
    events.byFeed.a = parsed('a', 'A').result.events;
    events.byFeed.b = parsed('b', 'B').result.events;
    events.validators.a = { rangeKey: 'k', etag: '"1"' };
    const before = [feed('a', 'https://a.test/a.ics'), feed('b', 'https://b.test/b.ics')];
    forgetChangedFeeds(before, [feed('a', 'https://new.test/a.ics'), feed('b', 'https://b.test/b.ics')]);
    expect(events.byFeed.a).toBeUndefined();
    expect(events.validators.a).toBeUndefined();
    expect(events.byFeed.b).toBeDefined();
  });
});

describe('forgetChangedFeeds and removed feeds', () => {
  it('cancels the request of a feed the new list dropped', async () => {
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation((source, _s, _e, opts) => {
      if (source.kind === 'user' && source.url.includes('b.test')) {
        signal = opts?.signal;
        return new Promise((_res, rej) => opts?.signal?.addEventListener('abort', () => rej(opts.signal!.reason)));
      }
      return Promise.resolve(parsed('a', 'A'));
    });
    const before = [...config.feeds];
    const done = loadAllFeeds(RANGE);
    config.feeds = [feed('a', 'https://a.test/a.ics')];
    forgetChangedFeeds(before, config.feeds);
    await done;
    expect(signal?.aborted).toBe(true);
    expect(events.byFeed.b).toBeUndefined();
  });
});

describe('a feed naming a zone Intl does not know', () => {
  it('falls back to the zone its name suggests', async () => {
    config.feeds = [{ ...feed('a', 'https://a.test/a.ics'), name: 'Tokyo office' }];
    fetchMock.mockImplementation(async () => {
      const p = parsed('a', 'x');
      return { ...p, result: { ...p.result, timezone: 'Tokyo Standard Time' } };
    });
    await loadAllFeeds(RANGE);
    expect(events.tzByFeed.a).toBe('Asia/Tokyo');
  });
});
