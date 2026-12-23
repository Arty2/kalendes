// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { calNameFromIcs, loadScratchpad, saveScratchpad, makeScratchpadEvent, reviseEvent, eventsToIcs, SCRATCHPAD_KEY } from './scratchpad';
import { SCRATCHPAD_FEED_ID } from './types';
import { EVENTS_CACHE_KEY } from './local-store';

beforeEach(() => {
  if (typeof localStorage !== 'undefined') localStorage.clear();
});

describe('scratchpad storage', () => {
  it('returns empty array when nothing is stored', () => {
    expect(loadScratchpad()).toEqual([]);
  });

  it('returns empty array for corrupt JSON', () => {
    localStorage.setItem(SCRATCHPAD_KEY, '{not json');
    expect(loadScratchpad()).toEqual([]);
  });

  it('leaves out an entry whose dates do not read, so the lane can still be saved', () => {
    const good = { uid: 'a', title: 'Good', description: '', descriptionSnippet: '', location: '', start: '2026-03-15T09:00:00.000Z', end: '2026-03-15T10:00:00.000Z', allDay: false };
    localStorage.setItem(SCRATCHPAD_KEY, JSON.stringify([good, { ...good, uid: 'b', start: 'not a date' }]));
    const loaded = loadScratchpad();
    expect(loaded.map((e) => e.uid)).toEqual(['a']);
    expect(saveScratchpad(loaded)).toBe(true);
  });

  it('makes room for a lane by dropping the feed events cache when storage is full', () => {
    localStorage.setItem(EVENTS_CACHE_KEY, 'x'.repeat(500));
    const realSetItem = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (localStorage.getItem(EVENTS_CACHE_KEY)) throw new DOMException('exceeded the quota', 'QuotaExceededError');
      realSetItem(key, value);
    });
    const ev = makeScratchpadEvent({ title: 'Kept', start: new Date('2026-03-15T09:00:00Z'), end: new Date('2026-03-15T10:00:00Z'), allDay: false });
    expect(saveScratchpad([ev])).toBe(true);
    spy.mockRestore();
    expect(localStorage.getItem(EVENTS_CACHE_KEY)).toBeNull();
    expect(loadScratchpad().map((e) => e.title)).toEqual(['Kept']);
  });

  it('reports a lane it could not store', () => {
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('exceeded the quota', 'QuotaExceededError');
    });
    expect(saveScratchpad([])).toBe(false);
    spy.mockRestore();
  });

  it('round-trips events with Date revival', () => {
    const start = new Date('2026-03-15T09:00:00.000Z');
    const end = new Date('2026-03-15T10:00:00.000Z');
    const ev = makeScratchpadEvent({
      title: 'Sync',
      start,
      end,
      allDay: false,
      location: 'Online',
      description: 'Notes here',
    });
    saveScratchpad([ev]);
    const loaded = loadScratchpad();
    expect(loaded).toHaveLength(1);
    expect(loaded[0]!.title).toBe('Sync');
    expect(loaded[0]!.feedId).toBe(SCRATCHPAD_FEED_ID);
    expect(loaded[0]!.start.toISOString()).toBe(start.toISOString());
    expect(loaded[0]!.end.toISOString()).toBe(end.toISOString());
    expect(loaded[0]!.allDay).toBe(false);
    expect(loaded[0]!.location).toBe('Online');
    expect(loaded[0]!.description).toBe('Notes here');
  });

  it('generates unique uids prefixed with scratch:', () => {
    const a = makeScratchpadEvent({
      title: 'A',
      start: new Date(),
      end: new Date(),
      allDay: true,
    });
    const b = makeScratchpadEvent({
      title: 'B',
      start: new Date(),
      end: new Date(),
      allDay: true,
    });
    expect(a.uid).not.toBe(b.uid);
    expect(a.uid.startsWith('scratch:')).toBe(true);
    expect(b.uid.startsWith('scratch:')).toBe(true);
  });

  it('derives a description snippet from the description', () => {
    const ev = makeScratchpadEvent({
      title: 'X',
      start: new Date(),
      end: new Date(),
      allDay: true,
      description: 'First line\nSecond line',
    });
    expect(ev.descriptionSnippet).toBe('First line');
  });

  it('round-trips the category field', () => {
    const ev = makeScratchpadEvent({
      title: 'C',
      start: new Date('2026-04-01T00:00:00Z'),
      end: new Date('2026-04-02T00:00:00Z'),
      allDay: true,
      category: 'guests',
    });
    expect(ev.category).toBe('guests');
    saveScratchpad([ev]);
    const loaded = loadScratchpad();
    expect(loaded[0]!.category).toBe('guests');
  });

  it("doesn't persist a 'none' category", () => {
    const ev = makeScratchpadEvent({
      title: 'C',
      start: new Date(),
      end: new Date(),
      allDay: true,
      category: 'none',
    });
    expect(ev.category).toBeUndefined();
  });
});

// The exported UID / SEQUENCE / LAST-MODIFIED are what let another calendar app
// treat a re-exported lane as an update rather than a second copy.
describe('iCal revision (UID / SEQUENCE / LAST-MODIFIED)', () => {
  const base = () =>
    makeScratchpadEvent({
      title: 'Standup',
      start: new Date('2026-05-04T07:00:00Z'),
      end: new Date('2026-05-04T07:15:00Z'),
      allDay: false,
    });
  const icsLines = (text: string, key: string): string[] =>
    text.split('\r\n').filter((l) => l.startsWith(key + ':'));

  it('keeps cancelled through save/load and exports it', () => {
    const ev = { ...base(), cancelled: true };
    saveScratchpad([ev, base()]);
    const [a, b] = loadScratchpad();
    expect(a).toMatchObject({ cancelled: true });
    expect(b!.cancelled).toBeUndefined();
    const ics = eventsToIcs([a!]);
    expect(icsLines(ics, 'STATUS')).toEqual(['STATUS:CANCELLED']);
    expect(icsLines(ics, 'TRANSP')).toEqual([]);
    expect(icsLines(eventsToIcs([b!]), 'STATUS')).toEqual([]);
  });

  it('keeps the uid through save/load and across repeated exports', () => {
    const ev = base();
    saveScratchpad([ev]);
    const [loaded] = loadScratchpad();
    expect(loaded!.uid).toBe(ev.uid);
    saveScratchpad([loaded!]);
    expect(loadScratchpad()[0]!.uid).toBe(ev.uid);
    expect(icsLines(eventsToIcs([loaded!]), 'UID')).toEqual(['UID:' + ev.uid]);
    expect(icsLines(eventsToIcs(loadScratchpad()), 'UID')).toEqual(['UID:' + ev.uid]);
  });

  it('assigns a missing uid once and persists it, instead of a new one per load', () => {
    localStorage.setItem(SCRATCHPAD_KEY, JSON.stringify([
      { title: 'Old', start: '2026-05-04T07:00:00Z', end: '2026-05-04T08:00:00Z', allDay: false },
    ]));
    const first = loadScratchpad()[0]!.uid;
    expect(first).toMatch(/^scratch:/);
    expect(loadScratchpad()[0]!.uid).toBe(first);
    expect(JSON.parse(localStorage.getItem(SCRATCHPAD_KEY)!)[0].uid).toBe(first);
  });

  it('reads lanes saved before revisions existed as sequence 0', () => {
    localStorage.setItem(SCRATCHPAD_KEY, JSON.stringify([
      { uid: 'scratch:a', title: 'Old', start: '2026-05-04T07:00:00Z', end: '2026-05-04T08:00:00Z', allDay: false },
    ]));
    const [ev] = loadScratchpad();
    expect(ev!.sequence).toBeUndefined();
    expect(ev!.lastModified).toBeUndefined();
    const ics = eventsToIcs([ev!]);
    expect(icsLines(ics, 'SEQUENCE')).toEqual(['SEQUENCE:0']);
    expect(icsLines(ics, 'LAST-MODIFIED')).toEqual([]);
  });

  it('bumps SEQUENCE and LAST-MODIFIED on an edit, keeping the uid', () => {
    const ev = base();
    const t1 = new Date('2026-05-01T10:00:00Z');
    const t2 = new Date('2026-05-02T11:30:00Z');
    const once = reviseEvent(ev, { ...base(), title: 'Standup (moved)' }, t1);
    expect(once.uid).toBe(ev.uid);
    expect(once.sequence).toBe(1);
    expect(once.lastModified).toEqual(t1);
    const twice = reviseEvent(once, { ...once, start: new Date('2026-05-05T07:00:00Z') }, t2);
    expect(twice.uid).toBe(ev.uid);
    expect(twice.sequence).toBe(2);
    const ics = eventsToIcs([twice]);
    expect(icsLines(ics, 'SEQUENCE')).toEqual(['SEQUENCE:2']);
    expect(icsLines(ics, 'LAST-MODIFIED')).toEqual(['LAST-MODIFIED:20260502T113000Z']);
  });

  it('keeps the revision when a save changed nothing', () => {
    const edited = reviseEvent(base(), { ...base(), title: 'X' }, new Date('2026-05-01T10:00:00Z'));
    const resaved = reviseEvent(edited, { ...edited, uid: 'ignored' }, new Date('2026-06-01T00:00:00Z'));
    expect(resaved.uid).toBe(edited.uid);
    expect(resaved.sequence).toBe(1);
    expect(resaved.lastModified).toEqual(new Date('2026-05-01T10:00:00Z'));
  });

  it('persists the revision', () => {
    const edited = reviseEvent(base(), { ...base(), title: 'X' }, new Date('2026-05-01T10:00:00Z'));
    saveScratchpad([edited]);
    const [back] = loadScratchpad();
    expect(back!.sequence).toBe(1);
    expect(back!.lastModified).toEqual(new Date('2026-05-01T10:00:00Z'));
  });
});

describe('eventsToIcs time zones', () => {
  const series = {
    uid: 'scratch:s', feedId: 'scratchpad:default', title: 'Standup', description: '', descriptionSnippet: '',
    location: '', allDay: false, start: new Date('2026-01-05T08:00:00Z'), end: new Date('2026-01-05T08:30:00Z'),
    rrule: 'FREQ=WEEKLY', tzid: 'Europe/Athens',
  };
  const vtz = (ics: string): string => ics.slice(ics.indexOf('BEGIN:VTIMEZONE'), ics.indexOf('END:VTIMEZONE'));
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-06-01T00:00:00Z'), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists the zone changes as they happened, then a verified yearly rule', () => {
    const ics = eventsToIcs([series]);
    const block = vtz(ics);
    expect(block).toContain('TZID:Europe/Athens');
    // Covered from the start of the series' first year.
    expect(block).toContain('BEGIN:STANDARD\r\nDTSTART:20260101T000000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0200');
    // This year's changes, written as they happen.
    expect(block).toContain('BEGIN:DAYLIGHT\r\nDTSTART:20260329T030000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0300');
    expect(block).toContain('BEGIN:STANDARD\r\nDTSTART:20261025T040000\r\nTZOFFSETFROM:+0300\r\nTZOFFSETTO:+0200');
    // From the year after next, the EU rule carries on.
    expect(block).toContain('DTSTART:20280326T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU');
    expect(block).toContain('RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU');
    expect(ics.indexOf('BEGIN:VTIMEZONE')).toBeLessThan(ics.indexOf('BEGIN:VEVENT'));
  });

  it('does not carry a rule a zone has since dropped', () => {
    // Brazil stopped DST in 2019: a 2018 series lists 2018's changes only.
    const block = vtz(eventsToIcs([{ ...series, tzid: 'America/Sao_Paulo', start: new Date('2018-03-05T12:00:00Z'), end: new Date('2018-03-05T13:00:00Z') }]));
    expect(block).toContain('TZOFFSETFROM:-0200\r\nTZOFFSETTO:-0300');
    expect(block).not.toContain('RRULE');
    // A New York start late on Dec 31 local (already 2026 in UTC) is covered
    // from its own year.
    const ny = vtz(eventsToIcs([{ ...series, tzid: 'America/New_York', start: new Date('2026-01-01T01:00:00Z'), end: new Date('2026-01-01T02:00:00Z') }]));
    expect(ny).toContain('DTSTART:20250101T000000');
    // A zone that never changes gets just its fixed offset.
    const tokyo = vtz(eventsToIcs([{ ...series, tzid: 'Asia/Tokyo' }]));
    expect(tokyo).toContain('TZOFFSETFROM:+0900\r\nTZOFFSETTO:+0900');
    expect(tokyo).not.toContain('DAYLIGHT');
  });
});

describe('calNameFromIcs', () => {
  const cal = (...lines: string[]) => ['BEGIN:VCALENDAR', ...lines, 'END:VCALENDAR'].join('\r\n');

  it('reads the name, unfolded and unescaped, even after a time zone block', () => {
    expect(calNameFromIcs(cal('X-WR-CALNAME:Talks\\, Concerts', 'BEGIN:VEVENT', 'END:VEVENT'))).toBe('Talks, Concerts');
    expect(calNameFromIcs(cal('BEGIN:VTIMEZONE', 'TZID:Europe/Athens', 'END:VTIMEZONE', 'X-WR-CALNAME:Long', ' er name'))).toBe('Longer name');
  });

  it("ignores a name inside an event, and a calendar without one", () => {
    expect(calNameFromIcs(cal('BEGIN:VEVENT', 'X-WR-CALNAME:Wrong', 'END:VEVENT'))).toBeNull();
    expect(calNameFromIcs(cal('PRODID:x'))).toBeNull();
  });
});

describe('iCal text', () => {
  const lane = (over: object) => ({ ...makeScratchpadEvent({ title: 'x', start: new Date('2026-03-15T09:00:00Z'), end: new Date('2026-03-15T10:00:00Z'), allDay: false }), ...over });
  it('writes a URL as it is, not escaped as text', () => {
    const ics = eventsToIcs([lane({ url: 'https://example.com/a,b;c' })], 'L');
    expect(ics).toContain('URL:https://example.com/a,b;c\r\n');
  });
  it('folds at 75 octets without splitting a character', () => {
    const title = '😀ά'.repeat(60);
    const ics = eventsToIcs([lane({ title })], 'L');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(ics.replace(/\r\n /g, '')).toContain('SUMMARY:' + title);
  });
  it('unescapes a calendar name in one pass', () => {
    expect(calNameFromIcs('BEGIN:VCALENDAR\r\nX-WR-CALNAME:a\\\\new\\, b\r\nBEGIN:VEVENT')).toBe('a\\new, b');
  });
});
