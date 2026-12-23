// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  encodeShareState,
  decodeShareState,
  buildShareUrl,
  readShareParam,
  SHARE_URL_LIMIT,
  tryNativeShare,
  stripShareParam,
  closeTruncatedJson,
  decideShareImport,
} from './share';
import { hashPin } from './kiosk-pin';
import { feedIdFor } from './ics';
import { defaultConfig } from './storage';
import type { AppConfig, CalendarFeed, FindReplaceRule, ParsedEvent } from './types';

function scratchEvent(over: Partial<ParsedEvent>): ParsedEvent {
  return {
    uid: 'scratch:1',
    feedId: 'scratchpad:trip',
    title: 'Event',
    description: '',
    descriptionSnippet: '',
    location: '',
    start: new Date('2026-03-10T09:00:00Z'),
    end: new Date('2026-03-10T10:00:00Z'),
    allDay: false,
    ...over,
  };
}

function localLane(feed: Partial<CalendarFeed>, events: ParsedEvent[]): { feed: CalendarFeed; events: ParsedEvent[] } {
  return {
    feed: {
      id: 'scratchpad:trip',
      source: { kind: 'scratchpad', id: 'trip' },
      name: 'My Trips',
      collapsed: false,
      order: 3,
      kind: 'events',
      category: 'none',
      ...feed,
    },
    events,
  };
}

function configWith(over: Partial<AppConfig>): AppConfig {
  return { ...defaultConfig(), ...over };
}

// A payload in the pre-compression format: plain base64url JSON. Kept as a
// sizing reference and to assert these links are now rejected.
function legacyPayload(obj: unknown): string {
  return btoa(JSON.stringify(obj))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

// A hand-built payload in the current compressed format, for feeding decode
// content that encodeShareState would never produce.
async function compressedPayload(obj: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes);
      c.close();
    },
  }).pipeThrough(new CompressionStream('deflate-raw') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  return '2.' + Buffer.from(out).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

describe('share encode/decode', () => {
  it('round-trips user feeds + rules', async () => {
    const cfg = configWith({
      feeds: [
        { id: 'a', source: { kind: 'user', url: 'https://example.com/cal.ics' }, name: 'Work', collapsed: false, order: 0, kind: 'events', category: 'none' },
        { id: 'b', source: { kind: 'user', url: 'https://example.com/h.ics' }, name: 'Holidays', collapsed: false, order: 1, kind: 'holidays', category: 'holidays' },
      ],
      rules: [
        { id: 'r1', find: 'foo', replace: 'bar', style: 'bold', category: 'none' },
        { id: 'r2', find: 'baz', replace: '', style: 'hidden', category: 'none' },
      ],
    });
    const payload = await encodeShareState(cfg);
    const decoded = await decodeShareState(payload);
    expect(decoded).not.toBeNull();
    expect(decoded!.feeds.length).toBe(2);
    expect((decoded!.feeds[0]!.source as { kind: 'user'; url: string }).url).toBe('https://example.com/cal.ics');
    expect(decoded!.feeds[0]!.name).toBe('Work');
    expect(decoded!.feeds[1]!.kind).toBe('holidays');
    expect(decoded!.rules.length).toBe(2);
    expect(decoded!.rules[0]!.style).toBe('bold');
  });

  it('drops then re-adds the https scheme, keeping the URL and feed id stable', async () => {
    const feed: CalendarFeed = {
      id: 'x', source: { kind: 'user', url: 'https://example.com/cal.ics' },
      name: 'Work', collapsed: false, order: 0, kind: 'events', category: 'none',
    };
    const decoded = await decodeShareState(await encodeShareState(configWith({ feeds: [feed] })));
    const got = decoded!.feeds[0]!;
    expect((got.source as { url: string }).url).toBe('https://example.com/cal.ics');
    // feedIdFor hashes the full URL — a correctly reconstructed scheme keeps it identical.
    expect(got.id).toBe(feedIdFor({ kind: 'user', url: 'https://example.com/cal.ics' }));
  });

  it('round-trips sub-lanes by location, and leaves packed feeds without the field', async () => {
    const base = { collapsed: false, kind: 'events' as const, category: 'none' as const };
    const byLoc: CalendarFeed = { ...base, id: 'a', source: { kind: 'user', url: 'https://example.com/a.ics' }, name: 'A', order: 0, subLanes: 'venue' };
    const packed: CalendarFeed = { ...base, id: 'b', source: { kind: 'user', url: 'https://example.com/b.ics' }, name: 'B', order: 1 };
    const decoded = await decodeShareState(await encodeShareState(configWith({ feeds: [byLoc, packed] })));
    expect(decoded!.feeds[0]!.subLanes).toBe('venue');
    expect('subLanes' in decoded!.feeds[1]!).toBe(false);
  });

  it('round-trips sub-lanes by locale', async () => {
    const feed: CalendarFeed = {
      id: 'c', source: { kind: 'user', url: 'https://example.com/c.ics' }, name: 'C', order: 0,
      collapsed: false, kind: 'events', category: 'none', subLanes: 'locale',
    };
    const decoded = await decodeShareState(await encodeShareState(configWith({ feeds: [feed] })));
    expect(decoded!.feeds[0]!.subLanes).toBe('locale');
  });

  it('round-trips each calendar grouping, and leaves auto out', async () => {
    const base = { collapsed: false, kind: 'events' as const, category: 'none' as const };
    const mk = (id: string, order: number, grouping?: 'repeated' | 'similar' | 'separate'): CalendarFeed => ({
      ...base, id, source: { kind: 'user', url: `https://example.com/${id}.ics` }, name: id, order, ...(grouping ? { grouping } : {}),
    });
    const decoded = await decodeShareState(await encodeShareState(configWith({
      feeds: [mk('a', 0, 'repeated'), mk('b', 1, 'similar'), mk('c', 2, 'separate'), mk('d', 3)],
    })));
    expect(decoded!.feeds.map((f) => f.grouping)).toEqual(['repeated', 'similar', 'separate', undefined]);
  });

  it('carries sub-lanes on a shared local lane', async () => {
    const feed: CalendarFeed = {
      id: 'scratchpad:x', source: { kind: 'scratchpad', id: 'x' }, name: 'Trip',
      collapsed: false, order: 0, kind: 'events', category: 'none', subLanes: 'venue',
    };
    const ev = { uid: 'u', feedId: feed.id, title: 'T', description: '', descriptionSnippet: '', location: 'Here', start: new Date('2026-03-01T10:00:00Z'), end: new Date('2026-03-01T11:00:00Z'), allDay: false };
    const decoded = await decodeShareState(await encodeShareState(configWith({ feeds: [feed] }), undefined, [{ feed, events: [ev] }]));
    expect(decoded!.localFeeds[0]!.subLanes).toBe('venue');
  });

  it('leaves hidden linked calendars out of the link', async () => {
    const base = { collapsed: false, kind: 'events' as const, category: 'none' as const };
    const shown: CalendarFeed = { ...base, id: 'a', source: { kind: 'user', url: 'https://example.com/a.ics' }, name: 'Shown', order: 0 };
    const hidden: CalendarFeed = { ...base, id: 'b', source: { kind: 'user', url: 'https://example.com/b.ics' }, name: 'Hidden', order: 1, hidden: true };
    const decoded = await decodeShareState(await encodeShareState(configWith({ feeds: [shown, hidden] })));
    expect(decoded!.feeds.map((f) => f.name)).toEqual(['Shown']);
  });

  it('leaves a non-https scheme (webcal://) intact through a round-trip', async () => {
    const feed: CalendarFeed = {
      id: 'x', source: { kind: 'user', url: 'webcal://example.com/cal.ics' },
      name: 'Sub', collapsed: false, order: 0, kind: 'events', category: 'none',
    };
    const decoded = await decodeShareState(await encodeShareState(configWith({ feeds: [feed] })));
    expect((decoded!.feeds[0]!.source as { url: string }).url).toBe('webcal://example.com/cal.ics');
  });

  it('decode tolerates a scheme-less u and one that already carries https (no doubling)', async () => {
    const payload = await compressedPayload({
      f: [
        { u: 'example.com/a.ics', n: 'Bare', h: 0 },
        { u: 'https://example.com/b.ics', n: 'Full', h: 0 },
      ],
      r: [],
    });
    const decoded = await decodeShareState(payload);
    expect((decoded!.feeds[0]!.source as { url: string }).url).toBe('https://example.com/a.ics');
    expect((decoded!.feeds[1]!.source as { url: string }).url).toBe('https://example.com/b.ics');
  });

  it('round-trips a feed color, block, and style', async () => {
    const cfg = configWith({
      feeds: [
        {
          id: 'a',
          source: { kind: 'user', url: 'https://example.com/cal.ics' },
          name: 'Work',
          collapsed: false,
          order: 0,
          kind: 'events',
          category: 'none',
          color: 'sky',
          block: 'off',
          style: 'bold',
        },
      ],
    });
    const decoded = await decodeShareState(await encodeShareState(cfg));
    const feed = decoded!.feeds[0]!;
    expect(feed.color).toBe('sky');
    expect(feed.block).toBe('off');
    expect(feed.style).toBe('bold');
  });

  it('round-trips a rule category, color, block, position, and disabled', async () => {
    const cfg = configWith({
      rules: [
        {
          id: 'r1',
          find: 'Standup',
          replace: 'Sync',
          style: 'muted',
          category: 'guests',
          color: 'lavender',
          block: 'local',
          position: 'start',
          disabled: true,
        },
      ],
    });
    const decoded = await decodeShareState(await encodeShareState(cfg));
    const rule = decoded!.rules[0]!;
    expect(rule.category).toBe('guests');
    expect(rule.color).toBe('lavender');
    expect(rule.block).toBe('local');
    expect(rule.position).toBe('start');
    expect(rule.disabled).toBe(true);
  });

  it('round-trips a length condition and the thin style', async () => {
    const cfg = configWith({
      rules: [
        { id: 'long', find: '', style: 'thin', category: 'none', duration: { than: 'longer', days: 30 } },
        { id: 'short', find: 'Talk', style: 'none', category: 'none', duration: { than: 'shorter', days: 2 } },
      ],
    });
    const decoded = await decodeShareState(await encodeShareState(cfg));
    expect(decoded!.rules.map((r) => [r.style, r.duration])).toEqual([
      ['thin', { than: 'longer', days: 30 }],
      ['none', { than: 'shorter', days: 2 }],
    ]);
    const bad = await decodeShareState(await compressedPayload({
      f: [], r: [{ i: 'r1', f: 'a', s: 'none', d: '>0' }, { i: 'r2', f: 'a', s: 'none', d: '=5' }],
    }));
    expect(bad!.rules.map((r) => r.duration)).toEqual([undefined, undefined]);
  });

  it('round-trips matte (no replace) and replace-with-blank rules', async () => {
    const cfg = configWith({
      rules: [
        { id: 'matte', find: 'CANCELED', style: 'striked', category: 'none' },
        { id: 'blank', find: 'Greek ', replace: '', style: 'none', category: 'none' },
        { id: 'text', find: 'Greek', replace: 'Orthodox', style: 'none', category: 'none' },
      ],
    });
    const decoded = await decodeShareState(await encodeShareState(cfg));
    expect(decoded!.rules.find((r) => r.id === 'matte')!.replace).toBeUndefined();
    expect(decoded!.rules.find((r) => r.id === 'blank')!.replace).toBe('');
    expect(decoded!.rules.find((r) => r.id === 'text')!.replace).toBe('Orthodox');
  });

  it('drops invalid feed/rule styling fields, falling back to defaults', async () => {
    const corrupt = await compressedPayload({
      f: [{ u: 'https://x.com/a.ics', n: 'X', h: 0, cl: 'chartreuse', bl: 'sometimes', st: 'sparkle' }],
      r: [{ i: 'r1', f: 'a', r: 'b', s: 'none', c: 'bogus', cl: 'ultraviolet', bl: 'maybe', p: 'middle' }],
    });
    const decoded = await decodeShareState(corrupt);
    const feed = decoded!.feeds[0]!;
    expect(feed.color).toBeUndefined();
    expect(feed.block).toBeUndefined();
    expect(feed.style).toBeUndefined();
    const rule = decoded!.rules[0]!;
    expect(rule.category).toBe('none');
    expect(rule.color).toBeUndefined();
    expect(rule.block).toBeUndefined();
    expect(rule.position).toBeUndefined();
    expect(rule.disabled).toBeUndefined();
  });

  it('round-trips view state when zoom is provided', async () => {
    const cfg = configWith({
      locale: 'el',
      dateFormat: 'DD.MM.YYYY',
      scheme: 'dark',
      palette: 'juniper',
    });
    const payload = await encodeShareState(cfg, '2-year');
    const decoded = await decodeShareState(payload);
    expect(decoded!.view).not.toBeNull();
    expect(decoded!.view!.zoom).toBe('2-year');
    expect(decoded!.view!.locale).toBe('el');
    expect(decoded!.view!.dateFormat).toBe('DD.MM.YYYY');
    expect(decoded!.view!.scheme).toBe('dark');
    expect(decoded!.view!.palette).toBe('juniper');
  });

  // Sharing 'shake' shares the mode, not whatever colour the sender happened to
  // have rolled — the recipient starts rolling their own.
  // Shake is a device-local plaything: it means nothing on a machine that can't
  // be shaken, and the recipient would get an appearance that re-rolls every
  // launch for no visible reason. It stays home; the rest of the view travels.
  it('leaves shake out of a share link on both axes', async () => {
    const cfg = configWith({ scheme: 'shake', palette: 'shake', locale: 'el' });
    const decoded = await decodeShareState(await encodeShareState(cfg, 'year'));
    expect(decoded!.view!.scheme).toBeUndefined();
    expect(decoded!.view!.palette).toBeUndefined();
    expect(decoded!.view!.zoom).toBe('year');
    expect(decoded!.view!.locale).toBe('el');
  });

  it('ignores shake in a link that already carries it', async () => {
    const corrupt = await compressedPayload({
      f: [], r: [], v: { z: '1y', t: 'shake', p: 'shake', l: 'el' },
    });
    const decoded = await decodeShareState(corrupt);
    expect(decoded!.view!.scheme).toBeUndefined();
    expect(decoded!.view!.palette).toBeUndefined();
    expect(decoded!.view!.locale).toBe('el');
  });

  it('still shares auto and a concrete flavor', async () => {
    const cfg = configWith({ scheme: 'auto', palette: 'juniper' });
    const decoded = await decodeShareState(await encodeShareState(cfg, 'year'));
    expect(decoded!.view!.scheme).toBe('auto');
    expect(decoded!.view!.palette).toBe('juniper');
  });

  it('returns view from config even without zoom', async () => {
    const cfg = configWith({ locale: 'en', dateFormat: 'YYYY-MM-DD', scheme: 'light' });
    const payload = await encodeShareState(cfg);
    const decoded = await decodeShareState(payload);
    expect(decoded!.view).not.toBeNull();
    expect(decoded!.view!.zoom).toBeUndefined();
    expect(decoded!.view!.locale).toBe('en');
  });

  it('ignores invalid view fields', async () => {
    const corrupt = await compressedPayload({ f: [], r: [], v: { z: 'bogus', l: 'xx', d: 'BAD', t: 'green' } });
    const decoded = await decodeShareState(corrupt);
    expect(decoded!.view).toBeNull();
  });

  it('skips secret feeds (only user feeds shareable)', async () => {
    const cfg = configWith({
      feeds: [
        { id: 's', source: { kind: 'secret', id: 'xx' }, name: 'Secret', collapsed: false, order: 0, kind: 'events', category: 'none' },
        { id: 'u', source: { kind: 'user', url: 'https://x.com/a.ics' }, name: 'Mine', collapsed: false, order: 1, kind: 'events', category: 'none' },
      ],
    });
    const payload = await encodeShareState(cfg);
    const decoded = await decodeShareState(payload);
    expect(decoded!.feeds.length).toBe(1);
    expect(decoded!.feeds[0]!.name).toBe('Mine');
  });

  it('produces a URL-safe payload with no +, /, or = characters', async () => {
    const cfg = configWith({});
    const payload = await encodeShareState(cfg);
    expect(payload).not.toMatch(/[+/=]/);
  });

  it('default config share URL stays well under the limit', async () => {
    const url = await buildShareUrl(defaultConfig(), 'month', 'https://heracl.es/calendari');
    expect(url.length).toBeLessThan(SHARE_URL_LIMIT);
  });

  it('returns null for malformed payload', async () => {
    expect(await decodeShareState('!!!not-base64!!!')).toBeNull();
    expect(await decodeShareState('')).toBeNull();
    // Compressed marker with garbage bytes after it.
    expect(await decodeShareState('2.!!!not-base64!!!')).toBeNull();
    expect(await decodeShareState('2.AAAA')).toBeNull();
  });

  it('returns empty arrays for an empty (but valid) payload', async () => {
    const empty = await encodeShareState(configWith({ feeds: [], rules: [] as FindReplaceRule[] }));
    const decoded = await decodeShareState(empty);
    expect(decoded!.feeds).toEqual([]);
    expect(decoded!.rules).toEqual([]);
  });

  it('round-trips a per-feed timezone override', async () => {
    const cfg = configWith({
      feeds: [
        {
          id: 'a',
          source: { kind: 'user', url: 'https://example.com/cal.ics' },
          name: 'Work',
          collapsed: false,
          order: 0,
          kind: 'events',
          category: 'none',
          timezone: 'America/Los_Angeles',
        },
      ],
    });
    const decoded = await decodeShareState(await encodeShareState(cfg));
    expect(decoded!.feeds[0]!.timezone).toBe('America/Los_Angeles');
  });

  it('rejects legacy uncompressed share links', async () => {
    const decoded = await decodeShareState(
      legacyPayload({
        f: [{ u: 'https://example.com/cal.ics', n: 'Work', h: 0 }],
        r: [],
      }),
    );
    expect(decoded).toBeNull();
  });

  it('compresses many-feed configs well under the uncompressed size', async () => {
    const feeds = Array.from({ length: 12 }, (_, i) => ({
      id: `f${i}`,
      source: {
        kind: 'user' as const,
        url: `https://calendar.google.com/calendar/ical/team${i}%40group.calendar.google.com/public/basic.ics`,
      },
      name: `Team calendar ${i}`,
      collapsed: false,
      order: i,
      kind: 'events' as const,
      category: 'none' as const,
    }));
    const cfg = configWith({ feeds });
    const payload = await encodeShareState(cfg);
    const uncompressed = legacyPayload; // sizing reference below
    const legacySize = uncompressed({
      f: feeds.map((f) => ({ u: f.source.url, n: f.name, h: 0 })),
      r: [],
    }).length;
    expect(payload.startsWith('2.')).toBe(true);
    // The compressed payload should undercut the legacy encoding by a wide
    // margin — this dozen-feed setup did not fit in SHARE_URL_LIMIT before.
    expect(payload.length).toBeLessThan(legacySize / 2);
    expect(payload.length).toBeLessThan(SHARE_URL_LIMIT);
    const decoded = await decodeShareState(payload);
    expect(decoded!.feeds).toHaveLength(12);
  });
});

describe('share links near the size limit', () => {
  // A setup that fills most of SHARE_URL_LIMIT: feeds, rules and a busy Draft
  // with descriptions and non-ASCII text.
  // Deterministic, poorly compressible text, so the link really nears the limit.
  function noise(seed: number, len: number): string {
    let x = seed * 2654435761 + 1;
    let out = '';
    for (let i = 0; i < len; i++) {
      x = (x * 1103515245 + 12345) % 2147483648;
      out += 'abcdefghijklmnopqrstuvwxyz0123456789'[x % 36];
    }
    return out;
  }

  function bigConfig(): { cfg: AppConfig; lanes: ReturnType<typeof localLane>[] } {
    const feeds = Array.from({ length: 10 }, (_, i) => ({
      id: `f${i}`,
      source: { kind: 'user' as const, url: `https://example.com/calendars/${i}/feed-${i * 7919}.ics` },
      // Repeated names are allowed (and must not trip the import dialog).
      name: i % 2 === 0 ? 'Work' : `Ομάδα ${i}`,
      collapsed: false,
      order: i,
      kind: 'events' as const,
      category: 'none' as const,
    }));
    const rules: FindReplaceRule[] = Array.from({ length: 8 }, (_, i) => ({
      id: `r${i}`, find: `pattern ${i}`, replace: `→ ${i}`, style: 'bold', category: 'none',
    }));
    const events = Array.from({ length: 30 }, (_, i) =>
      scratchEvent({
        uid: `scratch:${i}`,
        title: `Rehearsal ${i} — σκηνή`,
        description: noise(i, 24),
        start: new Date(Date.UTC(2026, 3, 1 + i, 9 + (i % 5))),
        end: new Date(Date.UTC(2026, 3, 1 + i, 11 + (i % 5))),
      }),
    );
    return { cfg: configWith({ feeds, rules }), lanes: [localLane({}, events)] };
  }

  it('a near-limit link round-trips through URL parsing', async () => {
    const { cfg, lanes } = bigConfig();
    const url = await buildShareUrl(cfg, 'month', 'https://kalendes.example/', lanes);
    expect(url.length).toBeGreaterThan(1000);
    expect(url.length).toBeLessThanOrEqual(SHARE_URL_LIMIT);
    const decoded = await decodeShareState(readShareParam(new URL(url).hash, '')!);
    expect(decoded!.feeds).toHaveLength(10);
    expect(decoded!.rules).toHaveLength(8);
    expect(decoded!.localFeeds[0]!.events).toHaveLength(30);
    expect(decoded!.localFeeds[0]!.events[29]!.title).toBe('Rehearsal 29 — σκηνή');
  });

  it('survives wrapping and trailing punctuation picked up in transit', async () => {
    const { cfg, lanes } = bigConfig();
    const payload = await encodeShareState(cfg, 'month', lanes);
    const wrapped = payload.slice(0, 300) + '\n  ' + payload.slice(300, 700) + ' ' + payload.slice(700) + ').';
    const decoded = await decodeShareState(wrapped);
    expect(decoded!.feeds).toHaveLength(10);
    // As it arrives through a query string (`%20`, `%0A`).
    const viaUrl = readShareParam('', '?s=' + encodeURIComponent(wrapped));
    expect((await decodeShareState(viaUrl!))!.rules).toHaveLength(8);
  });

  it('keeps what arrived of a link cut short, and says it was cut', async () => {
    const { cfg, lanes } = bigConfig();
    const payload = await encodeShareState(cfg, 'month', lanes);
    const full = (await decodeShareState(payload))!;
    expect(full.truncated).toBe(false);
    const fullEvents = full.localFeeds[0]!.events;
    let salvaged = 0;
    for (let len = 2; len < payload.length; len += 5) {
      const decoded = await decodeShareState(payload.slice(0, len));
      if (!decoded) continue;
      salvaged++;
      expect(decoded.truncated).toBe(true);
      // Only whole items, each exactly as the full link has it, in order.
      expect(decoded.feeds).toEqual(full.feeds.slice(0, decoded.feeds.length));
      expect(decoded.rules).toEqual(full.rules.slice(0, decoded.rules.length));
      if (decoded.rules.length > 0) expect(decoded.feeds).toHaveLength(10);
      for (const lane of decoded.localFeeds) {
        expect(lane.events.length).toBeGreaterThan(0);
        lane.events.forEach((ev, i) => {
          expect(ev.title).toBe(fullEvents[i]!.title);
          expect(ev.start.getTime()).toBe(fullEvents[i]!.start.getTime());
          expect(ev.end.getTime()).toBe(fullEvents[i]!.end.getTime());
          expect(ev.description).toBe(fullEvents[i]!.description);
        });
      }
    }
    // Most cuts leave something worth importing.
    expect(salvaged).toBeGreaterThan(payload.length / 5 / 2);
    // Cut near the end: every calendar and rule, most of the lane.
    const late = (await decodeShareState(payload.slice(0, payload.length - 20)))!;
    expect(late.feeds).toHaveLength(10);
    expect(late.rules).toHaveLength(8);
    expect(late.localFeeds[0]!.events.length).toBeGreaterThan(20);
  });

  it('keeps the kiosk PIN and view of a link cut in its events', async () => {
    const { cfg, lanes } = bigConfig();
    cfg.kioskPin = await hashPin('4321', 1000);
    const payload = await encodeShareState(cfg, 'quarter', lanes);
    const late = (await decodeShareState(payload.slice(0, payload.length - 20)))!;
    expect(late.truncated).toBe(true);
    expect(late.kioskPin).toBe(cfg.kioskPin);
    expect(late.view?.zoom).toBe('quarter');
    // A cut anywhere — the lanes, the rules, the calendars, the lock itself:
    // whatever is offered for import still carries the lock.
    for (let len = 2; len < payload.length; len++) {
      const cut = await decodeShareState(payload.slice(0, len));
      if (cut) expect(cut.kioskPin, `cut at ${len}`).toBe(cfg.kioskPin);
    }
  });

  it('a link missing its start imports nothing', async () => {
    const { cfg, lanes } = bigConfig();
    cfg.kioskPin = await hashPin('4321', 1000);
    const payload = await encodeShareState(cfg, 'quarter', lanes);
    for (let drop = 1; drop < 400; drop++) {
      expect(await decodeShareState('2.' + payload.slice(2 + drop)), `dropped ${drop}`).toBeNull();
    }
  });

  it('reads characters glued on after the end as junk, not a cut', async () => {
    const { cfg, lanes } = bigConfig();
    const payload = await encodeShareState(cfg, 'month', lanes);
    const decoded = await decodeShareState(payload + 'AAAAxyz');
    expect(decoded!.truncated).toBe(false);
    expect(decoded!.feeds).toHaveLength(10);
  });

  it('a link cut before anything whole arrived is still refused', async () => {
    const { cfg, lanes } = bigConfig();
    const payload = await encodeShareState(cfg, 'month', lanes);
    expect(await decodeShareState(payload.slice(0, 6))).toBeNull();
  });

  it('refuses a payload that inflates past the cap', async () => {
    const bomb = await compressedPayload({ f: [], r: [], pad: 'x'.repeat(2 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(SHARE_URL_LIMIT * 3);
    expect(await decodeShareState(bomb)).toBeNull();
  });
});

describe('share local (scratchpad) feeds', () => {
  it('round-trips a renamed local lane with its events and metadata', async () => {
    const lane = localLane(
      { name: 'Summer Trips', category: 'travel-international', timezone: 'America/New_York' },
      [
        scratchEvent({ title: 'Flight', location: 'JFK', description: 'Gate B12', url: 'https://air/1' }),
        scratchEvent({ uid: 's2', title: 'Hotel', allDay: true, start: new Date('2026-03-11T00:00:00Z'), end: new Date('2026-03-12T00:00:00Z') }),
      ],
    );
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [lane]));
    expect(decoded!.localFeeds).toHaveLength(1);
    const lf = decoded!.localFeeds[0]!;
    expect(lf.name).toBe('Summer Trips');
    expect(lf.category).toBe('travel-international');
    expect(lf.timezone).toBe('America/New_York');
    expect(lf.events).toHaveLength(2);
    expect(lf.events[0]!.title).toBe('Flight');
    expect(lf.events[0]!.location).toBe('JFK');
    expect(lf.events[0]!.description).toBe('Gate B12');
    expect(lf.events[0]!.url).toBe('https://air/1');
    // A fresh uid is generated on decode, not the sender's.
    expect(lf.events[0]!.uid).not.toBe('scratch:1');
  });

  it('drops an unsafe-scheme event URL on decode (no javascript: href round-trips)', async () => {
    const lane = localLane(
      { name: 'Malicious', category: 'none' },
      [scratchEvent({ title: 'Click me', url: 'javascript:alert(document.cookie)' })],
    );
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [lane]));
    const ev = decoded!.localFeeds[0]!.events[0]!;
    expect(ev.title).toBe('Click me');
    expect(ev.url).toBeUndefined();
  });

  it('preserves event instants exactly (no TZ/day shift) for all-day and timed events', async () => {
    const timed = scratchEvent({ start: new Date('2026-03-10T09:00:00Z'), end: new Date('2026-03-10T10:30:00Z') });
    const allDay = scratchEvent({ uid: 's2', allDay: true, start: new Date('2026-03-11T00:00:00Z'), end: new Date('2026-03-12T00:00:00Z') });
    const lane = localLane({}, [timed, allDay]);
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [lane]));
    const [dt, da] = decoded!.localFeeds[0]!.events;
    expect(dt!.start.getTime()).toBe(timed.start.getTime());
    expect(dt!.end.getTime()).toBe(timed.end.getTime());
    expect(dt!.allDay).toBe(false);
    expect(da!.start.getTime()).toBe(allDay.start.getTime());
    expect(da!.allDay).toBe(true);
  });

  it('keeps a repeating event repeating, with its zone and skipped days', async () => {
    const series = scratchEvent({
      start: new Date('2026-03-09T08:00:00Z'),
      end: new Date('2026-03-09T09:00:00Z'),
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      tzid: 'Europe/Athens',
      exdates: [new Date('2026-03-16T08:00:00Z')],
    });
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [localLane({}, [series])]));
    const ev = decoded!.localFeeds[0]!.events[0]!;
    expect(ev.rrule).toBe('FREQ=WEEKLY;BYDAY=MO');
    expect(ev.tzid).toBe('Europe/Athens');
    expect(ev.exdates).toEqual(series.exdates);
  });

  it('omits local lanes with no events', async () => {
    const lane = localLane({ name: 'Empty' }, []);
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [lane]));
    expect(decoded!.localFeeds).toHaveLength(0);
  });

  it('decodes older links (no lf field) with an empty localFeeds array', async () => {
    const decoded = await decodeShareState(await encodeShareState(defaultConfig()));
    expect(decoded!.localFeeds).toEqual([]);
  });

  it('encodes local lanes from localStorage when no lanes are passed', async () => {
    localStorage.setItem(
      'calendar-timeline:scratchpad:trip',
      JSON.stringify([
        { uid: 's1', title: 'Ferry', description: '', descriptionSnippet: '', location: '', start: '2026-04-01T08:00:00.000Z', end: '2026-04-01T09:00:00.000Z', allDay: false },
      ]),
    );
    const cfg = configWith({
      feeds: [localLane({}, []).feed],
    });
    const decoded = await decodeShareState(await encodeShareState(cfg));
    localStorage.removeItem('calendar-timeline:scratchpad:trip');
    expect(decoded!.localFeeds).toHaveLength(1);
    expect(decoded!.localFeeds[0]!.events[0]!.title).toBe('Ferry');
  });

  it('marks the built-in Draft as isDraft and round-trips its enabled state', async () => {
    const draft = localLane({ id: 'scratchpad:default', name: 'Draft' }, [scratchEvent({ title: 'Note' })]);
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [draft]));
    expect(decoded!.localFeeds).toHaveLength(1);
    expect(decoded!.localFeeds[0]!.isDraft).toBe(true);
    expect(decoded!.localFeeds[0]!.hidden).toBeUndefined(); // enabled
  });

  it('leaves hidden local lanes out, Draft included', async () => {
    const draft = localLane({ id: 'scratchpad:default', name: 'Draft', hidden: true }, [scratchEvent({ title: 'Note' })]);
    const trip = localLane({ id: 'scratchpad:trip', name: 'Trip', hidden: true }, [scratchEvent({ title: 'Flight' })]);
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [draft, trip]));
    expect(decoded!.localFeeds).toHaveLength(0);
  });

  it('keeps an empty enabled Draft (so its enabled state travels) but drops an empty non-Draft lane', async () => {
    const emptyEnabledDraft = localLane({ id: 'scratchpad:default', name: 'Draft' }, []);
    const emptyImported = localLane({ id: 'scratchpad:trip', name: 'Trip' }, []);
    const decoded = await decodeShareState(
      await encodeShareState(defaultConfig(), undefined, [emptyEnabledDraft, emptyImported]),
    );
    expect(decoded!.localFeeds).toHaveLength(1);
    expect(decoded!.localFeeds[0]!.isDraft).toBe(true);
    expect(decoded!.localFeeds[0]!.events).toHaveLength(0);
  });

  it('drops an empty hidden Draft (nothing to carry)', async () => {
    const emptyHiddenDraft = localLane({ id: 'scratchpad:default', name: 'Draft', hidden: true }, []);
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [emptyHiddenDraft]));
    expect(decoded!.localFeeds).toHaveLength(0);
  });

  it('non-Draft lanes decode with isDraft undefined', async () => {
    const lane = localLane({}, [scratchEvent({ title: 'X' })]);
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [lane]));
    expect(decoded!.localFeeds[0]!.isDraft).toBeUndefined();
  });

  it('reconstructs multiple events from minute deltas, in order', async () => {
    const a = scratchEvent({ title: 'A', start: new Date('2026-03-10T09:00:00Z'), end: new Date('2026-03-10T10:00:00Z') });
    const b = scratchEvent({ uid: 's2', title: 'B', start: new Date('2026-03-11T14:30:00Z'), end: new Date('2026-03-11T15:15:00Z') });
    const c = scratchEvent({ uid: 's3', title: 'C', start: new Date('2026-06-01T00:00:00Z'), end: new Date('2026-06-01T00:45:00Z') });
    const lane = localLane({}, [a, b, c]);
    const decoded = await decodeShareState(await encodeShareState(defaultConfig(), undefined, [lane]));
    const evs = decoded!.localFeeds[0]!.events;
    expect(evs.map((e) => e.title)).toEqual(['A', 'B', 'C']);
    for (const [i, src] of [a, b, c].entries()) {
      expect(evs[i]!.start.getTime()).toBe(src.start.getTime());
      expect(evs[i]!.end.getTime()).toBe(src.end.getTime());
    }
  });

  it('coarse timestamps keep local-lane links well under the URL limit', async () => {
    const events = Array.from({ length: 30 }, (_, i) =>
      scratchEvent({
        uid: `s${i}`,
        title: `Event ${i}`,
        start: new Date(2026, 2, 10, 9, 0, 0, 0 + i * 60_000),
        end: new Date(2026, 2, 10, 10, 0, 0, 0 + i * 60_000),
      }),
    );
    const lane = localLane({ name: 'Many' }, events);
    const url = await buildShareUrl(defaultConfig(), undefined, 'https://x/', [lane]);
    expect(url.length).toBeLessThan(SHARE_URL_LIMIT);
    const decoded = await decodeShareState(readShareParam(new URL(url).hash, '')!);
    expect(decoded!.localFeeds[0]!.events).toHaveLength(30);
  });
});

describe('tryNativeShare', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'share');

  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'share', original);
    else delete (navigator as { share?: unknown }).share;
  });

  function stubShare(impl: () => Promise<void>): void {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      writable: true,
      value: vi.fn(impl),
    });
  }

  it("reports 'shared' when the sheet completes", async () => {
    stubShare(() => Promise.resolve());
    expect(await tryNativeShare('https://x')).toBe('shared');
  });

  it("reports 'dismissed' when the user cancels (AbortError) so callers skip the clipboard", async () => {
    stubShare(() => Promise.reject(Object.assign(new Error('cancel'), { name: 'AbortError' })));
    expect(await tryNativeShare('https://x')).toBe('dismissed');
  });

  it("reports 'stuck' on InvalidStateError", async () => {
    stubShare(() =>
      Promise.reject(Object.assign(new Error('in progress'), { name: 'InvalidStateError' })),
    );
    expect(await tryNativeShare('https://x')).toBe('stuck');
  });

  it("reports 'fallback' for other rejections", async () => {
    stubShare(() => Promise.reject(Object.assign(new Error('nope'), { name: 'NotAllowedError' })));
    expect(await tryNativeShare('https://x')).toBe('fallback');
  });
});


// The payload lives in the fragment, which browsers never send to a server.
describe('share links stay out of server requests', () => {
  afterEach(() => history.replaceState(null, '', '/'));

  it('puts the payload in the fragment, with the marker but not the view keys', async () => {
    // The address's view keys stay out; the marker comes from the caller.
    history.replaceState(null, '', '/#z=1m&loc=el&df=iso&t=dark');
    const url = new URL(
      await buildShareUrl(defaultConfig(), 'month', 'https://x.example/', undefined, '2026-05-28..2026-06-04'),
    );
    expect(url.search).toBe('');
    const frag = new URLSearchParams(url.hash.slice(1));
    expect(frag.get('s')).toMatch(/^2\./);
    expect(frag.get('d')).toBe('2026-05-28..2026-06-04');
    expect(frag.has('z') || frag.has('loc') || frag.has('t')).toBe(false);
  });

  it('still reads a pre-fragment ?s= link', () => {
    expect(readShareParam('', '?s=2.abc')).toBe('2.abc');
    expect(readShareParam('#s=2.def', '?s=2.abc')).toBe('2.def');
  });

  it('strips the payload from both places and keeps the rest', () => {
    history.replaceState(null, '', '/?s=2.old#s=2.new&d=2026-05-28');
    stripShareParam();
    expect(location.search).toBe('');
    expect(location.hash).toBe('#d=2026-05-28');
  });
});

describe('closeTruncatedJson', () => {
  it('returns complete JSON as is', () => {
    expect(closeTruncatedJson('{"a":[1,2]}')).toBe('{"a":[1,2]}');
  });

  it('cuts back to the last complete value and marks the objects it closes', () => {
    expect(JSON.parse(closeTruncatedJson('{"f":[{"u":"a","n":"b"},{"u":"c"')!)).toEqual({
      f: [{ u: 'a', n: 'b' }, { '~cut': 1 }],
      '~cut': 1,
    });
  });

  it('never keeps a half string or a number that may have lost digits', () => {
    expect(JSON.parse(closeTruncatedJson('{"a":"x\\"y","b":"hal')!)).toEqual({ a: 'x"y', '~cut': 1 });
    expect(JSON.parse(closeTruncatedJson('{"a":[10,20,30')!)).toEqual({ a: [10, 20], '~cut': 1 });
  });

  it('ignores brackets and commas inside strings', () => {
    expect(JSON.parse(closeTruncatedJson('{"a":"},]{[,","b":[{"c":1}')!)).toEqual({ a: '},]{[,', b: [{ c: 1 }], '~cut': 1 });
  });

  it('returns null when nothing complete arrived', () => {
    expect(closeTruncatedJson('')).toBeNull();
    expect(closeTruncatedJson('"abc')).toBeNull();
  });
});

describe('kiosk PIN in share links', () => {
  const inflate = async (payload: string): Promise<Record<string, unknown>> => {
    const b64 = payload.slice(2).replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
    const out = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return JSON.parse(await new Response(out).text()) as Record<string, unknown>;
  };

  it('carries the hash, never the PIN, and the hash comes back intact', async () => {
    const cfg = configWith({ kioskPin: await hashPin('1357', 1000) });
    const payload = await encodeShareState(cfg);
    const raw = await inflate(payload);
    expect(raw.k).toBeUndefined();
    expect(raw.kh).toBe(cfg.kioskPin);
    expect(JSON.stringify(raw)).not.toContain('1357');
    expect((await decodeShareState(payload))!.kioskPin).toBe(cfg.kioskPin);
  });

  it('never shares plain digits, and ignores them in a link', async () => {
    const raw = await inflate(await encodeShareState(configWith({ kioskPin: '4321' })));
    expect(raw.kh).toBeUndefined();
    expect(JSON.stringify(raw)).not.toContain('4321');
    const decoded = await decodeShareState(await compressedPayload({ f: [], r: [], k: '4321' }));
    expect(decoded!.kioskPin).toBeNull();
  });

  it('drops a malformed PIN hash', async () => {
    const decoded = await decodeShareState(await compressedPayload({ f: [], r: [], kh: 'p1.4.1.x.y' }));
    expect(decoded!.kioskPin).toBeNull();
  });
});

describe('decideShareImport', () => {
  const link = { kiosk: false, truncated: false };
  const device = { locked: false, noPointer: false, fresh: false, canCheckPins: true };

  it('asks on a device someone can tap, importing by itself only plain links on a fresh install', () => {
    expect(decideShareImport(link, { ...device, fresh: true })).toEqual({ action: 'auto', sign: false });
    expect(decideShareImport(link, device)).toEqual({ action: 'ask' });
    expect(decideShareImport({ ...link, kiosk: true }, { ...device, fresh: true })).toEqual({ action: 'ask' });
    expect(decideShareImport({ ...link, truncated: true }, { ...device, fresh: true })).toEqual({ action: 'ask' });
  });

  it('refuses every link on a locked kiosk someone could unlock', () => {
    const locked = { ...device, locked: true };
    expect(decideShareImport(link, { ...locked, fresh: true })).toEqual({ action: 'refuse', reason: 'locked' });
    expect(decideShareImport({ ...link, kiosk: true }, locked)).toEqual({ action: 'refuse', reason: 'locked' });
  });

  it('imports every whole link by itself on a display with no pointer, lock or not', () => {
    const sign = { ...device, noPointer: true };
    const auto = { action: 'auto', sign: true };
    expect(decideShareImport(link, sign)).toEqual(auto);
    expect(decideShareImport({ ...link, kiosk: true }, sign)).toEqual(auto);
    expect(decideShareImport({ ...link, kiosk: true }, { ...sign, locked: true })).toEqual(auto);
    expect(decideShareImport(link, { ...sign, locked: true })).toEqual(auto);
    expect(decideShareImport({ kiosk: true, truncated: true }, sign)).toEqual({ action: 'refuse', reason: 'cut' });
  });

  it('refuses a kiosk link wherever its lock can\'t be checked, and only a kiosk link', () => {
    const insecure = { action: 'refuse', reason: 'insecure' };
    for (const d of [device, { ...device, fresh: true }, { ...device, noPointer: true }]) {
      expect(decideShareImport({ ...link, kiosk: true }, { ...d, canCheckPins: false })).toEqual(insecure);
    }
    expect(decideShareImport(link, { ...device, fresh: true, canCheckPins: false })).toEqual({ action: 'auto', sign: false });
  });
});

describe('local events in a damaged or odd link', () => {
  it('keeps a cancelled event cancelled', async () => {
    const lane = localLane({}, [scratchEvent({ cancelled: true }), scratchEvent({ uid: 'scratch:2' })]);
    const d = await decodeShareState(await encodeShareState(configWith({ feeds: [lane.feed] }), undefined, [lane]));
    expect(d!.localFeeds[0]!.events.map((e) => e.cancelled === true)).toEqual([true, false]);
  });
  it('drops an event with no real date, and dates skipped that are none', async () => {
    const ok = { t: 'ok', s: 29_000_000, e: 60, a: 0, r: 'FREQ=DAILY', x: [1440, 1e300] };
    const d = await decodeShareState(await compressedPayload({ f: [], r: [], lf: [{ n: 'L', ev: [ok, { t: 'far', s: 1e300, e: 1, a: 0 }] }] }));
    const evs = d!.localFeeds[0]!.events;
    expect(evs.map((e) => e.title)).toEqual(['ok']);
    expect(evs[0]!.exdates).toHaveLength(1);
  });
  it('reads a repeated rule once', async () => {
    const r = { i: 'same', f: 'x', s: 'bold' };
    const d = await decodeShareState(await compressedPayload({ f: [], r: [r, r] }));
    expect(d!.rules).toHaveLength(1);
  });
});
