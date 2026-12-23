import { describe, it, expect } from 'vitest';
import {
  filterRulePreview,
  dedupeDisplayEvents,
  formatEventOwnZone,
  titleGlyphs,
  emojiRuns,
  linkifyText,
  abbreviateUrl,
  safeHref,
  formatEventDateInfo,
  formatEventTimeLabel,
  mergeConsecutiveDays,
  collapseLocaleCopies,
  titleKey,
  eventDays,
  formatDaySpan,
  groupByTitle,
  groupTitle,
  sortForDisplay,
  pillUids,
  pillHolds,
  pillHoldsAny,
  textHasUrl,
} from './event-display';
import type { DisplayEvent } from './types';

function ev(uid: string, title: string, startIso: string, endIso: string): DisplayEvent {
  return {
    uid,
    feedId: 'f',
    title,
    description: '',
    descriptionSnippet: '',
    location: '',
    start: new Date(startIso),
    end: new Date(endIso),
    allDay: false,
    displayTitle: title,
    displayDescription: '',
    displayDescriptionSnippet: '',
    displayLocation: '',
    styleVariant: 'none',
    hidden: false,
    ruleCategory: null,
    ruleColor: null,
    ruleBlock: null,
  };
}

function allDayEv(uid: string, title: string, startIso: string, endIso: string): DisplayEvent {
  return { ...ev(uid, title, startIso, endIso), allDay: true };
}

describe('dedupeDisplayEvents', () => {
  it('collapses events with identical title + start + end into one with a count', () => {
    const out = dedupeDisplayEvents([
      ev('a', 'Studio Week', '2026-07-15T10:00:00Z', '2026-07-15T13:30:00Z'),
      ev('b', 'Studio Week', '2026-07-15T10:00:00Z', '2026-07-15T13:30:00Z'),
      ev('c', 'Studio Week', '2026-07-15T10:00:00Z', '2026-07-15T13:30:00Z'),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]!.dupCount).toBe(3);
    expect(out[0]!.uid).toBe('a'); // first occurrence is the representative
    // Every collapsed copy is retained (rep first) so the modal can page them.
    expect(out[0]!.dupMembers?.map((m) => m.uid)).toEqual(['a', 'b', 'c']);
  });

  it('leaves dupMembers unset for a unique event', () => {
    const out = dedupeDisplayEvents([
      ev('a', 'Solo', '2026-07-15T10:00:00Z', '2026-07-15T11:00:00Z'),
    ]);
    expect(out[0]!.dupMembers).toBeUndefined();
  });

  it('keeps events with the same title but different times distinct', () => {
    const out = dedupeDisplayEvents([
      ev('a', 'Rehearsal', '2026-07-15T10:00:00Z', '2026-07-15T11:00:00Z'),
      ev('b', 'Rehearsal', '2026-07-16T10:00:00Z', '2026-07-16T11:00:00Z'),
    ]);
    expect(out).toHaveLength(2);
    expect(out.every((e) => e.dupCount === 1)).toBe(true);
  });

  it('distinguishes different titles at the same time', () => {
    const out = dedupeDisplayEvents([
      ev('a', 'A', '2026-07-15T10:00:00Z', '2026-07-15T11:00:00Z'),
      ev('b', 'B', '2026-07-15T10:00:00Z', '2026-07-15T11:00:00Z'),
    ]);
    expect(out).toHaveLength(2);
  });

  it('does not mutate the input events', () => {
    const a = ev('a', 'X', '2026-07-15T10:00:00Z', '2026-07-15T11:00:00Z');
    const b = ev('b', 'X', '2026-07-15T10:00:00Z', '2026-07-15T11:00:00Z');
    dedupeDisplayEvents([a, b]);
    expect(a.dupCount).toBeUndefined();
    expect(b.dupCount).toBeUndefined();
  });
});

describe('mergeConsecutiveDays', () => {
  it('with byLocation, merges only days at the same location', () => {
    const at = (uid: string, loc: string, day: string) => ({
      ...allDayEv(uid, 'Trip', `2026-07-${day}T00:00:00Z`, `2026-07-${String(Number(day) + 1).padStart(2, '0')}T00:00:00Z`),
      location: loc,
      displayLocation: loc,
    });
    const days = [at('a', 'Rome', '13'), at('b', 'Rome', '14'), at('c', 'Milan', '15'), at('d', 'milan ', '16')];
    expect(mergeConsecutiveDays(days, 'UTC')).toHaveLength(1);
    const split = mergeConsecutiveDays(days, 'UTC', true);
    expect(split.map((e) => [e.displayLocation, e.spanDays])).toEqual([['Rome', 2], ['Milan', 2]]);
  });

  it('keeps every same-day repeat that has no neighbouring day', () => {
    const out = mergeConsecutiveDays(
      [
        ev('a', 'Lunch', '2026-07-15T12:00:00Z', '2026-07-15T13:00:00Z'),
        ev('b', 'Lunch', '2026-07-15T12:45:00Z', '2026-07-15T13:30:00Z'),
      ],
      'UTC',
    );
    expect(out.map((e) => e.uid)).toEqual(['a', 'b']);
  });

  it('collapses a run of consecutive same-title/same-time days into one bar', () => {
    const out = mergeConsecutiveDays(
      [
        ev('a', 'Rehearsal', '2026-07-15T10:00:00Z', '2026-07-15T20:00:00Z'),
        ev('b', 'Rehearsal', '2026-07-16T10:00:00Z', '2026-07-16T20:00:00Z'),
        ev('c', 'Rehearsal', '2026-07-17T10:00:00Z', '2026-07-17T20:00:00Z'),
        ev('d', 'Rehearsal', '2026-07-18T10:00:00Z', '2026-07-18T20:00:00Z'),
      ],
      'UTC',
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.spanDays).toBe(4);
    expect(out[0]!.uid).toBe('a'); // anchored on the first day
    expect(out[0]!.start.toISOString()).toBe('2026-07-15T10:00:00.000Z');
    expect(out[0]!.end.toISOString()).toBe('2026-07-18T20:00:00.000Z'); // extended to the last day
  });

  it('splits the run when a day is missing', () => {
    const out = mergeConsecutiveDays(
      [
        ev('a', 'Rehearsal', '2026-07-15T10:00:00Z', '2026-07-15T20:00:00Z'),
        ev('b', 'Rehearsal', '2026-07-16T10:00:00Z', '2026-07-16T20:00:00Z'),
        // gap on the 17th
        ev('c', 'Rehearsal', '2026-07-18T10:00:00Z', '2026-07-18T20:00:00Z'),
        ev('d', 'Rehearsal', '2026-07-19T10:00:00Z', '2026-07-19T20:00:00Z'),
      ],
      'UTC',
    );
    expect(out).toHaveLength(2);
    expect(out.map((e) => e.spanDays)).toEqual([2, 2]);
    expect(out[0]!.uid).toBe('a');
    expect(out[1]!.uid).toBe('c');
  });

  it('merges within ±1 hour of the anchor but not beyond', () => {
    const within = mergeConsecutiveDays(
      [
        ev('a', 'Rehearsal', '2026-07-15T10:00:00Z', '2026-07-15T13:00:00Z'),
        ev('b', 'Rehearsal', '2026-07-16T11:00:00Z', '2026-07-16T14:00:00Z'),
      ],
      'UTC',
    );
    expect(within).toHaveLength(1);
    expect(within[0]!.spanDays).toBe(2);

    const beyond = mergeConsecutiveDays(
      [
        ev('a', 'Rehearsal', '2026-07-15T10:00:00Z', '2026-07-15T13:00:00Z'),
        ev('b', 'Rehearsal', '2026-07-16T11:01:00Z', '2026-07-16T14:01:00Z'),
      ],
      'UTC',
    );
    expect(beyond).toHaveLength(2);
    expect(beyond.every((e) => e.spanDays === undefined)).toBe(true);
  });

  it('keeps two same-title series at different times of day separate', () => {
    const out = mergeConsecutiveDays(
      [
        ev('a1', 'Workshop', '2026-07-15T10:00:00Z', '2026-07-15T12:00:00Z'),
        ev('b1', 'Workshop', '2026-07-15T17:00:00Z', '2026-07-15T19:00:00Z'),
        ev('a2', 'Workshop', '2026-07-16T10:00:00Z', '2026-07-16T12:00:00Z'),
        ev('b2', 'Workshop', '2026-07-16T17:00:00Z', '2026-07-16T19:00:00Z'),
        ev('a3', 'Workshop', '2026-07-17T10:00:00Z', '2026-07-17T12:00:00Z'),
        ev('b3', 'Workshop', '2026-07-17T17:00:00Z', '2026-07-17T19:00:00Z'),
      ],
      'UTC',
    );
    expect(out).toHaveLength(2);
    expect(out.every((e) => e.spanDays === 3)).toBe(true);
    expect(out.map((e) => e.uid).sort()).toEqual(['a1', 'b1']);
  });

  it('merges consecutive all-day repeats by title alone', () => {
    const out = mergeConsecutiveDays(
      [
        allDayEv('a', 'Fair', '2026-07-15T00:00:00Z', '2026-07-16T00:00:00Z'),
        allDayEv('b', 'Fair', '2026-07-16T00:00:00Z', '2026-07-17T00:00:00Z'),
        allDayEv('c', 'Fair', '2026-07-17T00:00:00Z', '2026-07-18T00:00:00Z'),
      ],
      'UTC',
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.spanDays).toBe(3);
    expect(out[0]!.end.toISOString()).toBe('2026-07-18T00:00:00.000Z');
  });

  it('returns a start-sorted result regardless of input order', () => {
    // Focus/keyboard-nav indexing relies on this: the lane layout and every
    // nav list merge the same events and must agree on their order.
    const shuffled = [
      ev('c', 'Standup', '2026-07-17T09:00:00Z', '2026-07-17T09:15:00Z'),
      ev('a', 'Rehearsal', '2026-07-15T10:00:00Z', '2026-07-15T20:00:00Z'),
      ev('b', 'Rehearsal', '2026-07-16T10:00:00Z', '2026-07-16T20:00:00Z'),
    ];
    const out = mergeConsecutiveDays(shuffled, 'UTC');
    expect(out.map((e) => e.uid)).toEqual(['a', 'c']); // merged run 'a' (15-16), then 'c' (17)
    expect(out[0]!.spanDays).toBe(2);
  });

  it('exposes a start/end time range when merged members differ on both sides', () => {
    const out = mergeConsecutiveDays(
      [
        ev('a', 'R', '2026-07-15T10:00:00Z', '2026-07-15T16:00:00Z'),
        ev('b', 'R', '2026-07-16T10:00:00Z', '2026-07-16T15:00:00Z'),
        ev('c', 'R', '2026-07-17T10:30:00Z', '2026-07-17T16:00:00Z'),
      ],
      'UTC',
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.spanDays).toBe(3);
    expect(formatEventTimeLabel(out[0]!, '24h', 'UTC')).toBe('10:00/10:30 — 15:00/16:00');
  });

  it('slashes only the side that varies', () => {
    const out = mergeConsecutiveDays(
      [
        ev('a', 'R', '2026-07-15T10:00:00Z', '2026-07-15T16:00:00Z'),
        ev('b', 'R', '2026-07-16T10:00:00Z', '2026-07-16T15:00:00Z'),
      ],
      'UTC',
    );
    expect(out[0]!.spanStartRange).toBeUndefined(); // starts identical
    expect(formatEventTimeLabel(out[0]!, '24h', 'UTC')).toBe('10:00 — 15:00/16:00');
  });

  it('leaves lone events untouched and never mutates the input', () => {
    const a = ev('a', 'Rehearsal', '2026-07-15T10:00:00Z', '2026-07-15T20:00:00Z');
    const b = ev('b', 'Standup', '2026-07-16T09:00:00Z', '2026-07-16T09:15:00Z');
    const out = mergeConsecutiveDays([a, b], 'UTC');
    expect(out).toHaveLength(2);
    expect(out.every((e) => e.spanDays === undefined)).toBe(true);
    expect(a.spanDays).toBeUndefined();
    expect(a.end.toISOString()).toBe('2026-07-15T20:00:00.000Z');
  });
});

describe('formatEventTimeLabel', () => {
  it('shows a single start — end for a normal timed event', () => {
    expect(
      formatEventTimeLabel(ev('a', 'x', '2026-07-15T10:00:00Z', '2026-07-15T20:00:00Z'), '24h', 'UTC'),
    ).toBe('10:00 — 20:00');
  });

  it('is empty for an all-day event', () => {
    expect(
      formatEventTimeLabel(allDayEv('a', 'x', '2026-07-15T00:00:00Z', '2026-07-16T00:00:00Z'), '24h', 'UTC'),
    ).toBe('');
  });
});

describe('safeHref', () => {
  it('accepts http, https, and mailto', () => {
    expect(safeHref('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHref('http://example.com')).toBe('http://example.com');
    expect(safeHref('mailto:someone@example.com')).toBe('mailto:someone@example.com');
  });

  it('rejects javascript:, data:, vbscript:, and file: schemes', () => {
    expect(safeHref('javascript:alert(1)')).toBeUndefined();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(safeHref('vbscript:msgbox(1)')).toBeUndefined();
    expect(safeHref('file:///etc/passwd')).toBeUndefined();
  });

  it('rejects whitespace- and case-obfuscated dangerous schemes', () => {
    expect(safeHref('  javascript:alert(1)')).toBeUndefined();
    expect(safeHref('JavaScript:alert(1)')).toBeUndefined();
    expect(safeHref('\tjavascript:alert(1)')).toBeUndefined();
  });

  it('trims safe URLs but preserves them', () => {
    expect(safeHref('  https://example.com  ')).toBe('https://example.com');
  });

  it('rejects scheme-relative and relative URLs (always off-app links)', () => {
    expect(safeHref('//evil.example.com')).toBeUndefined();
    expect(safeHref('/local/path')).toBeUndefined();
    expect(safeHref('example.com')).toBeUndefined();
  });

  it('returns undefined for empty / non-string input', () => {
    expect(safeHref('')).toBeUndefined();
    expect(safeHref('   ')).toBeUndefined();
    expect(safeHref(undefined)).toBeUndefined();
    expect(safeHref(null)).toBeUndefined();
  });
});

describe('linkifyText', () => {
  it('wraps bare URLs in anchors and escapes surrounding text', () => {
    const html = linkifyText('see https://example.com/x?a=1 & <b>');
    expect(html).toContain('<a href="https://example.com/x?a=1"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('&amp; &lt;b&gt;');
  });

  it('marks anchors noopener noreferrer nofollow', () => {
    const html = linkifyText('see https://example.com');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  it('strips trailing punctuation from the linked URL', () => {
    const html = linkifyText('go to https://example.com.');
    expect(html).toContain('href="https://example.com"');
    // the trailing dot stays as text, outside the anchor
    expect(html).toMatch(/<\/a>\./);
  });

  it('abbreviate: shortens the visible text past the TLD but keeps the full href', () => {
    const html = linkifyText('see https://example.com/very/long/path?a=1', { abbreviate: true });
    expect(html).toContain('href="https://example.com/very/long/path?a=1"');
    expect(html).toContain('>https://example.com/very…</a>');
  });

  it('abbreviate: leaves a bare domain / short tail untouched', () => {
    const html = linkifyText('at https://example.com', { abbreviate: true });
    expect(html).toContain('>https://example.com</a>');
    expect(html).not.toContain('…');
  });
});

describe('abbreviateUrl', () => {
  it('keeps scheme+host and a few chars of the path', () => {
    expect(abbreviateUrl('https://example.com/very/long/path')).toBe('https://example.com/very…');
  });
  it('returns short URLs unchanged', () => {
    expect(abbreviateUrl('https://example.com')).toBe('https://example.com');
    expect(abbreviateUrl('https://example.com/')).toBe('https://example.com/');
  });
  it('truncates a long query on a bare host', () => {
    expect(abbreviateUrl('https://example.com?token=abcdefghij')).toBe('https://example.com?toke…');
  });
});

describe('formatEventDateInfo', () => {
  it('reports an hour/minute duration for a timed event', () => {
    const info = formatEventDateInfo(
      ev('a', 'x', '2026-07-15T10:00:00Z', '2026-07-15T13:30:00Z'),
      'YYYY-MM-DD',
      'en',
      '24h',
      'UTC',
    );
    expect(info.duration).toBe('3h 30m');
    expect(info.time).toContain('—');
  });

  it('reports a day count (not a raw hour total) for a merged consecutive-day run', () => {
    const info = formatEventDateInfo(
      { start: new Date('2026-07-15T10:00:00Z'), end: new Date('2026-07-18T20:00:00Z'), allDay: false, spanDays: 4 },
      'YYYY-MM-DD',
      'en',
      '24h',
      'UTC',
    );
    expect(info.duration).toBe('4 days');
    expect(info.time).toContain('—'); // still shows the shared daily time
  });

  it('reports a day count for a multi-day all-day event and no time', () => {
    const info = formatEventDateInfo(
      { start: new Date('2026-07-15T00:00:00Z'), end: new Date('2026-07-18T00:00:00Z'), allDay: true },
      'YYYY-MM-DD',
      'en',
      '24h',
      'UTC',
    );
    expect(info.time).toBe('');
    expect(info.duration).toBe('3 days');
  });

  it('names the weekday of a single-day event (localized)', () => {
    const single = ev('a', 'x', '2026-07-15T10:00:00Z', '2026-07-15T13:30:00Z');
    const en = formatEventDateInfo(single, 'YYYY-MM-DD', 'en', '24h', 'UTC');
    expect(en.multiDay).toBe(false);
    expect(en.weekday).toBe('Wednesday'); // 2026-07-15 is a Wednesday
    const el = formatEventDateInfo(single, 'YYYY-MM-DD', 'el', '24h', 'UTC');
    expect(el.weekday).toBe('Τετάρτη');
  });

  it('names the inclusive start–end weekdays for a multi-day event', () => {
    const info = formatEventDateInfo(
      { start: new Date('2026-07-15T00:00:00Z'), end: new Date('2026-07-18T00:00:00Z'), allDay: true },
      'YYYY-MM-DD',
      'en',
      '24h',
      'UTC',
    );
    expect(info.multiDay).toBe(true);
    // Exclusive end 07-18 ⇒ inclusive last day 07-17 (Friday).
    expect(info.weekday).toBe('Wednesday — Friday');
  });

  it('shows a timed event on its display-timezone date, matching the time (across midnight)', () => {
    // 22:30 UTC on 07-15 is 01:30 the next day in Athens (UTC+3, summer).
    const e = ev('a', 'x', '2026-07-15T22:30:00Z', '2026-07-15T23:30:00Z');
    const athens = formatEventDateInfo(e, 'YYYY-MM-DD', 'en', '24h', 'Europe/Athens');
    expect(athens.date).toBe('2026-07-16');
    expect(athens.time).toContain('01:30');
    expect(athens.weekday).toBe('Thursday'); // 2026-07-16
    // The same instant in UTC stays on 07-15.
    const utc = formatEventDateInfo(e, 'YYYY-MM-DD', 'en', '24h', 'UTC');
    expect(utc.date).toBe('2026-07-15');
    expect(utc.time).toContain('22:30');
  });

  it('keeps an all-day date timezone-agnostic (UTC) regardless of display zone', () => {
    const e = allDayEv('a', 'x', '2026-07-15T00:00:00Z', '2026-07-16T00:00:00Z');
    expect(formatEventDateInfo(e, 'YYYY-MM-DD', 'en', '24h', 'Europe/Athens').date).toBe('2026-07-15');
    expect(formatEventDateInfo(e, 'YYYY-MM-DD', 'en', '24h', 'America/New_York').date).toBe('2026-07-15');
  });
});

describe('formatEventOwnZone', () => {
  const at = (s: string, e: string) => ({ start: new Date(s), end: new Date(e), allDay: false });
  it('shows the times in the calendar zone when it differs', () => {
    // 14:00 Athens (+3) = 20:00 Tokyo.
    expect(formatEventOwnZone(at('2026-10-05T11:00:00Z', '2026-10-05T12:00:00Z'), 'Asia/Tokyo', 'Europe/Athens', '24h'))
      .toBe('20:00 — 21:00 JST · Tokyo, JP');
    // 23:00 Athens = 05:00 next day in Tokyo.
    expect(formatEventOwnZone(at('2026-10-05T20:00:00Z', '2026-10-05T21:00:00Z'), 'Asia/Tokyo', 'Europe/Athens', '24h'))
      .toBe('05:00 — 06:00 JST +1D · Tokyo, JP');
    expect(formatEventOwnZone(at('2026-10-05T13:00:00Z', '2026-10-05T14:00:00Z'), 'America/New_York', 'Europe/Athens', '24h'))
      .toBe('09:00 — 10:00 EDT · New York, US');
  });
  it('names just the zone for an all-day event', () => {
    const ev = { ...at('2026-10-05T00:00:00Z', '2026-10-06T00:00:00Z'), allDay: true };
    expect(formatEventOwnZone(ev, 'Asia/Tokyo', 'Europe/Athens', '24h')).toBe('JST · Tokyo, JP');
  });
  it('names a placeless zone once, and not at all for an all-day event', () => {
    expect(formatEventOwnZone(at('2026-10-05T11:00:00Z', '2026-10-05T12:00:00Z'), 'UTC', 'Europe/Athens', '24h'))
      .toBe('11:00 — 12:00 UTC');
    const ev = { ...at('2026-10-05T00:00:00Z', '2026-10-09T00:00:00Z'), allDay: true };
    expect(formatEventOwnZone(ev, 'UTC', 'Europe/Athens', '24h')).toBe('');
    expect(formatEventOwnZone(ev, 'Etc/UTC', 'Europe/Athens', '24h')).toBe('');
  });
  it('stays quiet for the same offset and unknown zones', () => {
    const ev = at('2026-10-05T11:00:00Z', '2026-10-05T12:00:00Z');
    expect(formatEventOwnZone(ev, 'Europe/Helsinki', 'Europe/Athens', '24h')).toBe('');
    expect(formatEventOwnZone(ev, null, 'Europe/Athens', '24h')).toBe('');
  });
});

describe('titleGlyphs', () => {
  it('drops the emoji-presentation selector and nothing else', () => {
    expect(titleGlyphs('Trip \u2708\uFE0F to \u{1F3DB}\uFE0F')).toBe('Trip \u2708 to \u{1F3DB}');
    expect(titleGlyphs('Plain')).toBe('Plain');
  });
});

describe('emojiRuns', () => {
  it('splits emoji from text, keeping sequences whole', () => {
    expect(emojiRuns('\u2708 Trip \u{1F468}\u200D\u{1F469}\u{1F1EC}\u{1F1F7}!')).toEqual([
      { text: '\u2708', emoji: true },
      { text: ' Trip ', emoji: false },
      { text: '\u{1F468}\u200D\u{1F469}\u{1F1EC}\u{1F1F7}', emoji: true },
      { text: '!', emoji: false },
    ]);
  });
  it('leaves plain text and \u00A9 \u00AE \u2122 as one text run', () => {
    expect(emojiRuns('Acme\u2122 \u00A9 2026')).toEqual([{ text: 'Acme\u2122 \u00A9 2026', emoji: false }]);
    expect(emojiRuns('')).toEqual([]);
  });
});

describe('collapseLocaleCopies', () => {
  const at = (uid: string, title: string, loc: string, startIso: string, endIso: string): DisplayEvent => ({
    ...ev(uid, title, startIso, endIso),
    location: loc,
    displayLocation: loc,
  });

  it('folds the same event at several locations of one locale into one pill listing the others', () => {
    const a = at('a', 'Fair', 'North Room (Harbour Hall)', '2026-03-02T09:00:00Z', '2026-03-02T17:00:00Z');
    const b = at('b', 'Fair', 'South Room (Harbour Hall)', '2026-03-02T09:00:00Z', '2026-03-02T17:00:00Z');
    const c = at('c', 'Fair', 'Loft (Harbour Hall)', '2026-03-02T09:00:00Z', '2026-03-02T17:00:00Z');
    const out = collapseLocaleCopies([a, b, c]);
    expect(out).toHaveLength(1);
    expect(out[0]!.uid).toBe('a');
    expect(out[0]!.alsoAt).toEqual(['South Room (Harbour Hall)', 'Loft (Harbour Hall)']);
    expect(out[0]!.foldedCopies!.map((e) => e.uid)).toEqual(['b', 'c']);
    // Not a duplicate count: the ×N badge stays as it was.
    expect(out[0]!.dupCount).toBeUndefined();
    // The caller's events are left alone.
    expect(a.alsoAt).toBeUndefined();
  });

  it('keeps apart other locales, times and titles, and folds only different locations', () => {
    const t = ['2026-03-02T09:00:00Z', '2026-03-02T17:00:00Z'] as const;
    const out = collapseLocaleCopies([
      at('a', 'Fair', 'North Room (Harbour Hall)', ...t),
      at('b', 'Fair', 'Studio (Mill Yard)', ...t),
      at('c', 'Fair', 'South Room (Harbour Hall)', '2026-03-02T10:00:00Z', '2026-03-02T17:00:00Z'),
      at('d', 'Talk', 'South Room (Harbour Hall)', ...t),
      // A second copy at the same location, and copies with no location at
      // all, keep their own pills as before.
      at('e', 'Fair', 'north room (Harbour Hall)', ...t),
      at('f', 'Fair', '', ...t),
      at('g', 'Fair', '', ...t),
    ]);
    expect(out.map((e) => e.uid)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(out[0]!.alsoAt).toBeUndefined();
  });

  it('lets a locale band merge a run of days across its locations', () => {
    const tz = 'Europe/Athens';
    const out = mergeConsecutiveDays(
      collapseLocaleCopies([
        at('a', 'Fair', 'North Room (Harbour Hall)', '2026-03-02T09:00:00Z', '2026-03-02T17:00:00Z'),
        at('b', 'Fair', 'South Room (Harbour Hall)', '2026-03-02T09:00:00Z', '2026-03-02T17:00:00Z'),
        at('c', 'Fair', 'North Room (Harbour Hall)', '2026-03-03T09:00:00Z', '2026-03-03T17:00:00Z'),
        at('d', 'Fair', 'Studio (Mill Yard)', '2026-03-03T09:00:00Z', '2026-03-03T17:00:00Z'),
      ]),
      tz,
      'locale',
    );
    // One two-day bar in Harbour Hall (its first day naming the other location),
    // and Mill Yard's day on its own.
    expect(out).toHaveLength(2);
    const hall = out.find((e) => e.uid === 'a')!;
    expect(hall.spanDays).toBe(2);
    expect(hall.spanMembers![0]!.alsoAt).toEqual(['South Room (Harbour Hall)']);
    expect(out.find((e) => e.uid === 'd')!.spanDays).toBeUndefined();
  });
});

describe('titleKey', () => {
  it('ignores case, accents, punctuation and spacing', () => {
    expect(titleKey('Book Fair')).toBe('book fair');
    expect(titleKey('  BOOK   FAIR: ')).toBe('book fair');
    expect(titleKey('Book-Fair')).toBe('book fair');
    expect(titleKey('Café Night')).toBe(titleKey('CAFE NIGHT'));
    expect(titleKey('Θέατρο')).toBe(titleKey('ΘΕΑΤΡΟ'));
  });

  it('keeps different words apart', () => {
    expect(titleKey('Book Fair')).not.toBe(titleKey('Book Fair Setup'));
    expect(titleKey('Talk 1')).not.toBe(titleKey('Talk 2'));
  });
});

describe('mergeConsecutiveDays with similar titles', () => {
  it('runs days whose titles differ only in case or punctuation into one bar', () => {
    const out = mergeConsecutiveDays(
      [
        ev('a', 'Book Fair', '2026-03-02T09:00:00Z', '2026-03-02T17:00:00Z'),
        ev('b', 'BOOK FAIR', '2026-03-03T09:00:00Z', '2026-03-03T17:00:00Z'),
        ev('c', 'Book-Fair:', '2026-03-04T09:00:00Z', '2026-03-04T17:00:00Z'),
      ],
      'Europe/Athens',
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.spanDays).toBe(3);
    // The bar takes its first day's spelling.
    expect(out[0]!.displayTitle).toBe('Book Fair');
  });
});

describe('eventDays / formatDaySpan', () => {
  const tz = 'Europe/Athens';
  const day = (iso: string): number => Date.parse(iso + 'T00:00:00Z');

  it('reads a timed event on its days in the display zone', () => {
    // 23:30 UTC on the 1st is already the 2nd in Athens.
    expect(eventDays(ev('a', 'T', '2026-03-01T23:30:00Z', '2026-03-02T01:00:00Z'), tz)).toEqual([day('2026-03-02'), day('2026-03-02')]);
    expect(eventDays(ev('b', 'T', '2026-03-02T09:00:00Z', '2026-03-04T09:00:00Z'), tz)).toEqual([day('2026-03-02'), day('2026-03-04')]);
  });

  it('reads an all-day event on its own days, the end exclusive', () => {
    expect(eventDays(allDayEv('a', 'T', '2026-03-02T00:00:00Z', '2026-03-05T00:00:00Z'), tz)).toEqual([day('2026-03-02'), day('2026-03-04')]);
    expect(eventDays(allDayEv('b', 'T', '2026-03-02T00:00:00Z', '2026-03-03T00:00:00Z'), tz)).toEqual([day('2026-03-02'), day('2026-03-02')]);
  });

  it('writes a day, a run in a month, or a run across months', () => {
    expect(formatDaySpan(day('2026-03-02'), day('2026-03-02'), 'en')).toBe('2 MAR');
    expect(formatDaySpan(day('2026-03-02'), day('2026-03-05'), 'en')).toBe('2—5 MAR');
    expect(formatDaySpan(day('2026-03-30'), day('2026-04-02'), 'en')).toBe('30 MAR—2 APR');
  });
});

describe('groupByTitle', () => {
  it('groups by similar title in first-seen order, singles included', () => {
    const items = [
      ev('a', 'Book Fair', '2026-03-02T09:00:00Z', '2026-03-02T10:00:00Z'),
      ev('b', 'Talk', '2026-03-02T11:00:00Z', '2026-03-02T12:00:00Z'),
      ev('c', 'BOOK FAIR', '2026-03-03T09:00:00Z', '2026-03-03T10:00:00Z'),
    ];
    const groups = groupByTitle(items, (e) => e);
    expect(groups.map((g) => g.items.map((e) => e.uid))).toEqual([['a', 'c'], ['b']]);
    expect(groups[0]!.label).toBe('Book Fair');
  });
});

describe('groupTitle', () => {
  const short = (title: string): DisplayEvent => ev('x', title, '2026-03-02T09:00:00Z', '2026-03-02T10:30:00Z');

  it('groups a short event by the text before its first separator', () => {
    for (const t of ['Fair: setup', 'Fair | talks', 'Fair (day 2)', 'Fair - tour', 'Fair – tour', 'Fair — tour']) {
      expect(groupTitle(short(t))).toEqual({ key: 'fair', label: 'Fair' });
    }
    // A title that is just the shared part joins them.
    expect(groupTitle(short('FAIR')).key).toBe('fair');
  });

  it('keeps the whole title without a separator, or when the part before one has no letters', () => {
    expect(groupTitle(short('Fair setup')).key).toBe('fair setup');
    // A hyphen inside a word isn't a separator.
    expect(groupTitle(short('Pre-fair setup')).key).toBe('pre fair setup');
    expect(groupTitle(short('10:30 Talk')).key).toBe('10 30 talk');
    // Nor is the colon inside a time later in the title.
    expect(groupTitle(short('Meeting 10:30')).key).toBe('meeting 10 30');
    expect(groupTitle(short('Meeting 10:45')).key).toBe('meeting 10 45');
    expect(groupTitle(short('Meeting: 10:30')).key).toBe('meeting');
  });

  it('applies only to timed events under four hours', () => {
    expect(groupTitle(ev('l', 'Fair: setup', '2026-03-02T09:00:00Z', '2026-03-02T13:00:00Z')).key).toBe('fair setup');
    expect(groupTitle(allDayEv('a', 'Fair: setup', '2026-03-02T00:00:00Z', '2026-03-03T00:00:00Z')).key).toBe('fair setup');
  });

  it('lets the tray group them and the timeline run their days together under the shared part', () => {
    const items = [short('Fair: setup'), { ...short('Fair (day 2)'), uid: 'y' }, { ...short('Talk'), uid: 'z' }];
    expect(groupByTitle(items, (e) => e).map((g) => [g.label, g.items.length])).toEqual([['Fair', 2], ['Talk', 1]]);
    const out = mergeConsecutiveDays(
      [
        ev('a', 'Fair: setup', '2026-03-02T09:00:00Z', '2026-03-02T10:00:00Z'),
        ev('b', 'Fair: talks', '2026-03-03T09:00:00Z', '2026-03-03T10:00:00Z'),
      ],
      'Europe/Athens',
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.displayTitle).toBe('Fair');
    expect(out[0]!.spanMembers!.map((m) => m.displayTitle)).toEqual(['Fair: setup', 'Fair: talks']);
  });
});

describe('calendar Grouping', () => {
  const tz = 'Europe/Athens';
  const fairDays = (): DisplayEvent[] => [
    ev('a', 'Fair: setup', '2026-03-02T09:00:00Z', '2026-03-02T10:00:00Z'),
    ev('b', 'Fair: talks', '2026-03-03T09:00:00Z', '2026-03-03T10:00:00Z'),
    ev('c', 'Fair: setup', '2026-03-04T09:00:00Z', '2026-03-04T10:00:00Z'),
  ];

  it('runs only equal titles together when similar ones are off (Group Repeated)', () => {
    // a and c aren't consecutive, b differs: three pills.
    expect(mergeConsecutiveDays(fairDays(), tz, false, false)).toHaveLength(3);
    // With similar titles on (Auto) the three days are one bar.
    expect(mergeConsecutiveDays(fairDays(), tz, false, true)).toHaveLength(1);
  });

  it('groups tray items by each calendar’s own rule', () => {
    const items = fairDays();
    const by = (g: 'auto' | 'repeated' | 'similar' | 'separate') =>
      groupByTitle(items, (e) => e, () => g).map((x) => x.items.map((e) => e.uid));
    expect(by('auto')).toEqual([['a', 'b', 'c']]);
    expect(by('similar')).toEqual([['a', 'b', 'c']]);
    expect(by('repeated')).toEqual([['a', 'c'], ['b']]);
    expect(by('separate')).toEqual([['a'], ['b'], ['c']]);
  });

  it('sorts a row that doesn’t run its days together like the merge does', () => {
    const later = ev('z', 'Z', '2026-03-05T09:00:00Z', '2026-03-05T10:00:00Z');
    const tieB = ev('b', 'B', '2026-03-02T09:00:00Z', '2026-03-02T10:00:00Z');
    const tieA = ev('a', 'A', '2026-03-02T09:00:00Z', '2026-03-02T10:00:00Z');
    const input = [later, tieB, tieA];
    expect(sortForDisplay(input).map((e) => e.uid)).toEqual(['a', 'b', 'z']);
    expect(input.map((e) => e.uid)).toEqual(['z', 'b', 'a']);
  });
});

describe('pillUids', () => {
  it('lists every event a combined pill stands for', () => {
    const copy1 = ev('c1', 'Fair', '2026-03-02T09:00:00Z', '2026-03-02T10:00:00Z');
    const copy2 = ev('c2', 'Fair', '2026-03-03T09:00:00Z', '2026-03-03T10:00:00Z');
    const day1 = { ...ev('d1', 'Fair', '2026-03-02T09:00:00Z', '2026-03-02T10:00:00Z'), foldedCopies: [copy1] };
    const day2 = { ...ev('d2', 'Fair', '2026-03-03T09:00:00Z', '2026-03-03T10:00:00Z'), foldedCopies: [copy2] };
    const run = { ...day1, spanMembers: [day1, day2] };
    expect(pillUids(run).sort()).toEqual(['c1', 'c2', 'd1', 'd2']);
    expect(pillHolds(run, 'c2')).toBe(true);
    expect(pillHolds(run, 'x')).toBe(false);
    expect(pillHoldsAny(run, new Set(['x', 'd2']))).toBe(true);
    expect(pillHoldsAny(run, new Set())).toBe(false);
  });

  it('is just the event for a plain pill', () => {
    const plain = ev('p', 'Talk', '2026-03-02T09:00:00Z', '2026-03-02T10:00:00Z');
    expect(pillUids(plain)).toEqual(['p']);
    expect(pillHolds(plain, 'p')).toBe(true);
  });
});

describe('filterRulePreview with a length', () => {
  it('adds the length after the text, in the largest unit it fills', () => {
    expect(filterRulePreview({ find: '', duration: { than: 'longer', days: 42 } })).toBe('(any) · > 6W');
    expect(filterRulePreview({ find: '', duration: { than: 'longer', days: 60 } })).toBe('(any) · > 2M');
    expect(filterRulePreview({ find: 'Talk', replace: '', duration: { than: 'shorter', days: 2 } })).toBe('Talk ⧽ (blank) · < 2D');
  });
});

describe('textHasUrl', () => {
  it('finds the address as a link of its own, not as the start of a longer one', () => {
    expect(textHasUrl('Tickets: https://x.org/e/1.', 'https://x.org/e/1')).toBe(true);
    expect(textHasUrl('See https://x.org/e/12', 'https://x.org/e/1')).toBe(false);
    expect(textHasUrl('No link here', 'https://x.org/e/1')).toBe(false);
  });
  it('finds an address that ends in its own bracket', () => {
    const url = 'https://en.wikipedia.org/wiki/Foo_(bar)';
    expect(textHasUrl(`See ${url}.`, url)).toBe(true);
    expect(textHasUrl(`(see ${url})`, url)).toBe(true);
  });
});

describe('titleKey of titles with no letters', () => {
  it('keeps two emoji titles apart', () => {
    expect(titleKey('🎂')).not.toBe(titleKey('🎄'));
    expect(titleKey(' 🎂 ')).toBe(titleKey('🎂'));
  });
});
