<script lang="ts">
  import CalendarName from './CalendarName.svelte';
  import { tick, untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { scrollIntoViewBelowHeading } from '../lib/motion';
  import IconButton from './IconButton.svelte';
  import ConfirmButton from './ConfirmButton.svelte';
  import Icon from './Icon.svelte';
  import LocalBadge from './LocalBadge.svelte';
  import RulesEditor from './RulesEditor.svelte';
  import { createDismissPress } from '../lib/dialog-press';
  import ConfigActions from './settings/ConfigActions.svelte';
  import { createDragReorder, reorderFlipDuration } from '../lib/drag-reorder.svelte';
  import {
    config,
    ui,
    events,
    effectiveFeedTz,
    createImportedLane,
    nextFeedOrder,
    removeLocalLane,
    laneExport,
    markLaneExported,
    clearDraftLane,
    stepFontSize,
    setFontSize,
  } from '../lib/state.svelte';
  import { uiSizeGesture } from '../lib/ui-size-gesture';
  import { online } from '../lib/online.svelte';
  import { viewport } from '../lib/viewport.svelte';
  import {
    loadSettingsSections,
    saveSettingsSections,
    REFRESH_INTERVAL_OPTIONS,
    uniqueFeedId,
  } from '../lib/storage';
  import { feedIdFor } from '../lib/ics';
  import { forgetFeedData } from '../lib/feed-loader.svelte';
  import { normalizeFeedUrl } from '../lib/feed-url';
  import { dropPrefetch, prefetchFeed } from '../lib/feed-prefetch';
  import {
    eventsToIcs,
    exportLaneFilename,
  } from '../lib/scratchpad';
  import { makeRule } from '../lib/rules';
  import { detectFeedCategory, nextIncrementalName, UNTITLED } from '../lib/feed-form';
  import { swatchHatch } from '../lib/blocking';
  import {
    formatTimezoneLabel,
    formatUtcOffset,
    formatTzOption,
    formatAutoLabel,
    offsetMinutes,
    resolveLocalTz,
    TZ_PINNED,
    TZ_REST,
  } from '../lib/format';
  import { panelOpen, canVibrate } from '../lib/haptics';
  import { categoryIcon } from '../lib/icons';
  import {
    CALENDAR_COLORS,
    DEFAULT_PALETTE_FLAVOR,
    SCRATCHPAD_FEED_ID,
    FONT_SIZES,
    DEFAULT_FONT_SIZE,
    type Block,
    type CalendarColor,
    type CalendarFeed,
    type DateFormat,
    type FeedCategory,
    type FindReplaceRule,
    type Haptics,
    type Locale,
    type MatchPosition,
    type RuleDuration,
    type Motion,
    type Palette,
    type Scheme,
    type Spacing,
    type StyleVariant,
    type SubLanes,
    type Grouping,
    type TimeFormat,
    type TraySide,
    type FeedFetch,
    type NextEvents,
    FEED_ERROR_ICON_PX,
  } from '../lib/types';

  type Props = { onClose: () => void };
  const { onClose }: Props = $props();

  // The panel only mounts when opened — fire a firm pulse, like the tray.
  $effect(() => {
    panelOpen();
  });

  // Each section's <details> open state survives close/reopen (and reloads):
  // restored on mount, persisted on every toggle.
  const sections = $state(loadSettingsSections());
  $effect(() => {
    saveSettingsSections({ ...sections });
  });

  const ADD_NEW_ID = '__add-new__';
  let panelEl: HTMLElement | undefined = $state();

  // Flag each section heading with data-stuck while it's pinned to the top of the
  // scroll body, so its dashed bottom rule only shows when it's actually sticky
  // (not while resting in normal flow). The -1px top rootMargin means a summary
  // pinned at top:0 has its top clipped → intersectionRatio < 1 → stuck.
  $effect(() => {
    const root = panelEl?.querySelector('.panel-body');
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          // A summary pinned at top:0 is clipped by the -1px top margin →
          // ratio < 1. Headings scrolled fully above also report ratio < 1, but
          // they're clipped by the panel's overflow, so their rule never shows.
          (e.target as HTMLElement).toggleAttribute('data-stuck', e.intersectionRatio < 1);
        }
      },
      { root, threshold: [1], rootMargin: '-1px 0px 0px 0px' },
    );
    root.querySelectorAll('details.group > summary').forEach((s) => io.observe(s));
    return () => io.disconnect();
  });
  let dismissing = $state(false);
  let swipeStartX: number | null = null;
  let swipeStartY: number | null = null;
  // Fallback close for the swipe-dismiss: `onClose()` normally fires from the
  // transform `transitionend`, but Chrome doesn't reliably dispatch it for the
  // ~0ms transition reduced motion forces — so the panel would hang. This timer
  // guarantees the close; the transitionend wins the fast path when motion is on.
  let dismissTimer: ReturnType<typeof setTimeout> | null = null;
  $effect(() => () => { if (dismissTimer) clearTimeout(dismissTimer); });
  let editingFeedId: string | null = $state(null);
  let editingRuleId: string | null = $state(null);

  // Tracks the inline feed Delete confirm button so Cancel/Save can be gated
  // while a deletion is armed in its cooldown.
  let deleteFeedState: 'idle' | 'confirm' | 'done' | 'undo' = $state('idle');

  // The Delete/Clear confirm button and its cooldown state are a single instance
  // reused across rows (only one edit form is open at a time). Switching to
  // another calendar mid-countdown would otherwise mount the next row's button
  // already showing a stuck "Undo" with no timer to resolve it — so reset the
  // pending delete whenever the edited row changes (a switch cancels the delete).
  $effect(() => {
    void editingFeedId;
    deleteFeedState = 'idle';
  });

  const press = createDismissPress();
  function onPanelPointerDown(e: PointerEvent): void {
    if (!e.isPrimary) return;
    if (dismissing) return;
    swipeStartX = e.clientX;
    swipeStartY = e.clientY;
  }
  function onPanelPointerUp(e: PointerEvent): void {
    if (swipeStartX == null || swipeStartY == null || dismissing) return;
    const dx = e.clientX - swipeStartX;
    const dy = e.clientY - swipeStartY;
    swipeStartX = null;
    swipeStartY = null;
    if (dx > 80 && Math.abs(dx) > Math.abs(dy) && press.mayDismiss(e)) startDismiss();
  }
  function onPanelPointerCancel(): void {
    swipeStartX = null;
    swipeStartY = null;
  }
  // Trigger the slide-out and arm the fallback close (see dismissTimer).
  function startDismiss(): void {
    dismissing = true;
    if (dismissTimer) clearTimeout(dismissTimer);
    dismissTimer = setTimeout(() => {
      dismissTimer = null;
      dismissing = false;
      onClose();
    }, 200);
  }
  function onPanelTransitionEnd(e: TransitionEvent): void {
    if (e.target !== panelEl) return;
    if (dismissing && e.propertyName === 'transform') {
      if (dismissTimer) {
        clearTimeout(dismissTimer);
        dismissTimer = null;
      }
      dismissing = false;
      onClose();
    }
  }
  let formUrl = $state('');
  let formName = $state('');
  let formCategory: FeedCategory = $state('none');
  let formBlock: Block = $state('none');
  let formTimezone = $state('');
  // Style/Color for the add-new form (the edit form applies them live via
  // setFeedStyle/setFeedColor; a not-yet-created feed carries them on the form
  // until submit). '' / null mean "Default" / "No color".
  let formStyle: StyleVariant | '' = $state('');
  let formColor: CalendarColor | null = $state(null);
  let formHidden = $state(false);
  let formSubLanes: SubLanes = $state('none');
  let formGrouping: Grouping = $state('auto');
  let formError: string | null = $state(null);
  let listContainer: HTMLUListElement | undefined = $state();

  const editingFeed = $derived(
    editingFeedId && editingFeedId !== ADD_NEW_ID
      ? config.feeds.find((f) => f.id === editingFeedId) ?? null
      : null,
  );
  const addingNew = $derived(editingFeedId === ADD_NEW_ID);

  // A new calendar's name: a moment after its URL is typed, the feed is fetched
  // (and parsed, for a quick first load once saved), and the name it gives
  // itself fills the Name field — while that is empty, or still holds the last
  // name filled in this way. A name typed by hand is never replaced.
  // The pause after the last change to the URL before its feed is fetched, so
  // typing a URL doesn't send a request per key; leaving the field asks at once.
  const NAME_LOOKUP_DELAY_MS = 1500;
  let autoName = '';
  let readingName = $state(false);
  // The name the open calendar's feed gives itself ('' if none known): the Name
  // field's placeholder, and what an emptied Name saves as. Marked by a "*".
  let formFeedName = $state('');
  const namePlaceholder = $derived(readingName ? 'Reading the calendar’s name…' : formFeedName || 'My calendar');
  function lookupCandidate(raw: string): string | null {
    if (!raw) return null;
    try {
      const url = normalizeFeedUrl(raw);
      const u = new URL(url);
      // A feed lives at a path: a bare host is most likely still being typed.
      return u.protocol === 'https:' && u.hostname.includes('.') && u.pathname.length > 1 ? url : null;
    } catch {
      return null;
    }
  }
  // Fetch the typed URL's feed (once per URL: prefetchFeed reuses a request)
  // and fill the Name field from it.
  function lookUpName(): void {
    if (!addingNew) return;
    const typed = formUrl.trim();
    const url = lookupCandidate(typed);
    if (!url || hasFeedUrl(url)) return;
    readingName = true;
    void prefetchFeed(url, config.feedFetch).then((name) => {
      if (formUrl.trim() !== typed) return; // the URL changed meanwhile
      readingName = false;
      formFeedName = name ?? '';
      if (name && (formName.trim() === '' || formName === autoName)) {
        formName = name;
        autoName = name;
      }
    });
  }
  $effect(() => {
    if (!addingNew) return;
    // Restart the wait on every change to the URL or the fetch mode, and forget
    // what the last URL's feed said: its name (a filled-in one too) isn't this one's.
    void formUrl;
    void config.feedFetch;
    untrack(() => {
      readingName = false;
      formFeedName = '';
      if (autoName && formName === autoName) formName = '';
      autoName = '';
    });
    const timer = setTimeout(lookUpName, NAME_LOOKUP_DELAY_MS);
    return () => clearTimeout(timer);
  });
  const sortedFeeds = $derived([...config.feeds].sort((a, b) => a.order - b.order));

  // Close the form, dropping the feed fetched while it was open.
  function clearForm(): void {
    dropPrefetch();
    resetForm();
  }

  // Close the form. Saving a new calendar calls this directly: the feed fetched
  // while the form was open stays for its first load to take.
  function resetForm(): void {
    autoName = '';
    formFeedName = '';
    readingName = false;
    editingFeedId = null;
    formUrl = '';
    formName = '';
    formCategory = 'none';
    formBlock = 'none';
    formTimezone = '';
    formStyle = '';
    formColor = null;
    formHidden = false;
    formSubLanes = 'none';
    formGrouping = 'auto';
    formError = null;
  }

  // Ctrl/⌘+S saves the open calendar form (add or edit), mirroring the Save
  // button — skipped during the delete-confirm cooldown, where Save is disabled.
  $effect(() => {
    if (editingFeedId === null || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        if (deleteFeedState === 'done' || deleteFeedState === 'undo') return;
        submitForm(e);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  let draftRule: FindReplaceRule | null = $state(null);

  // Opening another rule (or closing the form any other way) abandons an
  // unsaved new one: its card is gone, and a draft left behind would make
  // + Add a no-op.
  $effect(() => {
    if (draftRule && editingRuleId !== draftRule.id) draftRule = null;
  });

  function addRule(): void {
    if (draftRule && editingRuleId === draftRule.id) return;
    const rule = makeRule();
    draftRule = rule;
    editingRuleId = rule.id;
  }

  function commitDraftRule(updates: { find: string; replace: string | undefined; style: StyleVariant; category: FeedCategory; color: CalendarColor | undefined; block: Block | undefined; position: MatchPosition; duration: RuleDuration | undefined; disabled: boolean }): void {
    if (!draftRule) return;
    const next: FindReplaceRule = { ...draftRule, ...updates };
    if (next.position === 'any') delete next.position;
    if (next.replace === undefined) delete next.replace;
    if (!next.duration) delete next.duration;
    config.rules = [...config.rules, next];
    draftRule = null;
    editingRuleId = null;
  }

  function discardDraftRule(): void {
    draftRule = null;
    editingRuleId = null;
  }

  function startEdit(feed: CalendarFeed): void {
    editingFeedId = feed.id;
    formUrl = feed.source.kind === 'user' ? feed.source.url : '';
    formName = feed.name;
    formFeedName = feed.feedName ?? '';
    formCategory = feed.category ?? (feed.kind === 'holidays' ? 'holidays' : 'none');
    formBlock = feed.block ?? 'none';
    formTimezone = feed.timezone ?? '';
    formStyle = feed.style ?? '';
    formColor = feed.color ?? null;
    formHidden = !!feed.hidden;
    formSubLanes = feed.subLanes ?? 'none';
    formGrouping = feed.grouping ?? 'auto';
    formError = null;
    scrollEditingFeedIntoView(feed.id);
  }

  function startAdd(): void {
    editingFeedId = ADD_NEW_ID;
    formUrl = '';
    formName = '';
    formCategory = 'none';
    formBlock = 'none';
    formTimezone = '';
    formStyle = '';
    formColor = null;
    formHidden = false;
    formSubLanes = 'none';
    formGrouping = 'auto';
    formError = null;
    scrollEditingFeedIntoView(ADD_NEW_ID);
  }

  function scrollEditingFeedIntoView(id: string): void {
    // tick() (not queueMicrotask) so the scroll runs after any just-triggered
    // section expansion has rendered the card.
    void tick().then(() => {
      const item = listContainer?.querySelector<HTMLElement>(
        `[data-feed-card="${CSS.escape(id)}"]`,
      );
      if (item) scrollIntoViewBelowHeading(item);
    });
  }

  $effect(() => {
    const targetId = ui.settingsAutoEditFeedId;
    if (!targetId) return;
    const feed = config.feeds.find((f) => f.id === targetId);
    // Opening a feed to edit (from the row header or the raw-view modal) must
    // reveal it — expand the Calendars section if it's collapsed.
    if (feed) {
      sections.calendars = true;
      startEdit(feed);
    }
    ui.settingsAutoEditFeedId = null;
  });

  $effect(() => {
    const targetId = ui.settingsAutoEditRuleId;
    if (!targetId) return;
    if (config.rules.some((r) => r.id === targetId)) {
      // Same for a filter opened from the raw-view modal.
      sections.filters = true;
      editingRuleId = targetId;
    }
    ui.settingsAutoEditRuleId = null;
  });

  $effect(() => {
    const rule = ui.settingsDraftRule;
    if (!rule) return;
    // "+ Rule" from the event card: the same unsaved draft as + Add.
    sections.filters = true;
    draftRule = rule;
    editingRuleId = rule.id;
    ui.settingsDraftRule = null;
  });

  // Opened from the event card on a calendar or rule: once that form has been
  // open, closing it (Save or Cancel) closes Settings too, and EventModal
  // reopens the card. Opening anything else instead stays in Settings; so does
  // deleting the target (the card would show what it no longer has). A new
  // rule's draft closes Settings on Save and on Cancel alike.
  let returnArmed = false;
  $effect(() => {
    const target = ui.settingsReturnTo;
    if (!target) {
      returnArmed = false;
      return;
    }
    const editing = target.kind === 'feed' ? editingFeedId : editingRuleId;
    if (editing === target.id) {
      returnArmed = true;
      return;
    }
    if (!returnArmed) return;
    returnArmed = false;
    ui.settingsReturnTo = null;
    // A draft closes by Save or Cancel only; anything else must still exist.
    const exists =
      target.draft ||
      (target.kind === 'feed'
        ? untrack(() => config.feeds.some((f) => f.id === target.id))
        : untrack(() => config.rules.some((r) => r.id === target.id)));
    if (editing === null && exists) ui.settingsOpen = false;
  });

  // Placeholder name for a blank-titled new calendar: the next free "<base> N"
  // (e.g. "Draft 1", "Untitled 2") so they don't all collapse to one name.
  function hasFeedUrl(url: string, exceptId?: string): boolean {
    return config.feeds.some((f) => f.id !== exceptId && f.source.kind === 'user' && f.source.url === url);
  }

  function submitForm(e: Event): void {
    e.preventDefault();
    formError = null;
    if (editingFeed) {
      const target = config.feeds.find((f) => f.id === editingFeed.id);
      if (!target) return;
      const editedUrl =
        !isScratchpad(target) && target.source.kind === 'user' && formUrl.trim()
          ? normalizeFeedUrl(formUrl)
          : null;
      if (editedUrl && hasFeedUrl(editedUrl, target.id)) {
        formError = 'A feed with this URL already exists.';
        return;
      }
      // An emptied Name falls back to the feed's own name (its placeholder) —
      // unless the URL changed, when that name belonged to the old feed.
      const urlChanged = !!editedUrl && target.source.kind === 'user' && editedUrl !== target.source.url;
      target.name = formName.trim() || (urlChanged ? undefined : target.feedName) || target.name;
      const resolvedCategory = resolveCategory();
      target.category = resolvedCategory;
      target.kind = resolvedCategory === 'holidays' ? 'holidays' : 'events';
      // Style / Color are committed here (on Save), not live — so Cancel reverts.
      if (formStyle) target.style = formStyle;
      else delete target.style;
      if (formColor) target.color = formColor;
      else delete target.color;
      if (formBlock !== 'none') target.block = formBlock;
      else delete target.block;
      // `hidden` is toggled live via the row eye, not the edit form — don't
      // clobber it here.
      if (formTimezone) target.timezone = formTimezone;
      else delete target.timezone;
      if (formSubLanes !== 'none') target.subLanes = formSubLanes;
      else delete target.subLanes;
      if (formGrouping !== 'auto') target.grouping = formGrouping;
      else delete target.grouping;
      // A new source reloads through App's load effect (it tracks the remote
      // feeds' sources); other edits need no fetch.
      if (editedUrl && target.source.kind === 'user' && editedUrl !== target.source.url) {
        target.source = { kind: 'user', url: editedUrl };
        delete target.feedName; // the old feed's; the new one's comes with its first load
        forgetFeedData(target.id); // nothing held for the old URL is this one's
      }
      clearForm();
      return;
    }
    const resolvedCategory = resolveCategory();
    // No URL → a local (scratchpad) calendar, like the Draft but user-added.
    if (!formUrl.trim()) {
      createImportedLane(formName.trim() || nextIncrementalName('Draft', config.feeds.map((f) => f.name)), [], {
        category: resolvedCategory,
        timezone: formTimezone || undefined,
        style: formStyle || undefined,
        color: formColor ?? undefined,
        hidden: formHidden,
        subLanes: formSubLanes,
        grouping: formGrouping,
      });
      clearForm();
      return;
    }
    const source = { kind: 'user' as const, url: normalizeFeedUrl(formUrl) };
    if (hasFeedUrl(source.url)) {
      formError = 'A feed with this URL already exists.';
      return;
    }
    const id = uniqueFeedId(feedIdFor(source), config.feeds);
    const feed: CalendarFeed = {
      id,
      source,
      name: formName.trim() || formFeedName || nextIncrementalName(UNTITLED, config.feeds.map((f) => f.name)),
      ...(formFeedName ? { feedName: formFeedName } : {}),
      collapsed: false,
      order: nextFeedOrder(),
      kind: resolvedCategory === 'holidays' ? 'holidays' : 'events',
      category: resolvedCategory,
      ...(formStyle ? { style: formStyle } : {}),
      ...(formColor ? { color: formColor } : {}),
      ...(formBlock !== 'none' ? { block: formBlock } : {}),
      ...(formTimezone ? { timezone: formTimezone } : {}),
      ...(formHidden ? { hidden: true } : {}),
      ...(formSubLanes !== 'none' ? { subLanes: formSubLanes } : {}),
      ...(formGrouping !== 'auto' ? { grouping: formGrouping } : {}),
    };
    // App's load effect fetches it (it tracks the feed list), taking the copy
    // fetched while the form was open.
    config.feeds.push(feed);
    resetForm();
  }

  function commitRemoveFeed(id: string): void {
    // Local lanes (Draft + imported .ics) keep their events in the scratchpad
    // store; purge it so a deleted lane does not resurrect on reload.
    if (id.startsWith('scratchpad:')) removeLocalLane(id);
    config.feeds = config.feeds.filter((f) => f.id !== id);
    if (editingFeedId === id) clearForm();
  }

  function isScratchpad(feed: CalendarFeed): boolean {
    return feed.source.kind === 'scratchpad';
  }

  // The built-in Draft lane is permanent; imported .ics lanes and URL feeds can
  // be deleted.
  function isDeletableFeed(feed: CalendarFeed): boolean {
    if (feed.source.kind === 'scratchpad') return (feed.source.id ?? 'default') !== 'default';
    return feed.source.kind === 'user';
  }

  function toggleHidden(feed: CalendarFeed): void {
    const target = config.feeds.find((f) => f.id === feed.id);
    if (!target) return;
    if (target.hidden) delete target.hidden;
    else target.hidden = true;
  }

  // Drag-reorder: rewrite every feed's `order` to its new position in the list.
  function applyFeedOrder(orderedIds: string[]): void {
    orderedIds.forEach((id, i) => {
      const target = config.feeds.find((c) => c.id === id);
      if (target) target.order = i;
    });
  }

  let feedRowEls: Record<string, HTMLLIElement> = {};
  const feedDnd = createDragReorder({
    getOrderedIds: () => sortedFeeds.map((f) => f.id),
    getRowEl: (id) => feedRowEls[id],
    onReorder: applyFeedOrder,
  });

  // While dragging, render the live preview order (the grabbed row shown at the
  // drop slot); otherwise the normal sorted order.
  const displayFeeds = $derived.by(() => {
    const ids = feedDnd.previewIds;
    if (!ids) return sortedFeeds;
    const byId = new Map(config.feeds.map((f) => [f.id, f]));
    return ids.map((id) => byId.get(id)).filter((f): f is CalendarFeed => !!f);
  });

  function exportLaneIcs(feed: CalendarFeed): void {
    const evs = events.byFeed[feed.id] ?? [];
    const ics = eventsToIcs(evs, feed.name);
    const blob = new Blob([ics], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportLaneFilename(feed.name);
    a.click();
    URL.revokeObjectURL(url);
    markLaneExported(feed.id);
  }

  const schemeOptions: { id: Scheme; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'shake', label: 'Shake!' },
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
  ];
  const paletteOptions: { id: Palette; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'shake', label: 'Shake!' },
    { id: 'pepper', label: 'Pepper' },
    { id: 'juniper', label: 'Juniper' },
    { id: 'bergamot', label: 'Bergamot' },
    { id: 'rose', label: 'Rose' },
    { id: 'cinnamon', label: 'Cinnamon' },
    { id: 'sage', label: 'Sage' },
  ];
  const spacingOptions: { id: Spacing; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'condensed', label: 'Condensed' },
    { id: 'relaxed', label: 'Relaxed' },
  ];
  // How each mode works is the README's (Privacy): the labels alone here.
  const feedFetchOptions: { id: FeedFetch; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'direct', label: 'Direct' },
    { id: 'proxy', label: 'Proxy' },
  ];

  const traySideOptions: { id: TraySide; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'bottom', label: 'Bottom' },
    { id: 'left', label: 'Left' },
  ];
  const nextEventsOptions: { id: NextEvents; label: string }[] = [
    { id: 'all', label: 'Everything' },
    { id: 'allday', label: 'All Day' },
    { id: 'timed', label: 'Short' },
    { id: 'none', label: 'None' },
  ];
  const motionOptions: { id: Motion; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'reduced', label: 'Disabled' },
    { id: 'full', label: 'Enabled' },
  ];
  const hapticsOptions: { id: Haptics; label: string }[] = [
    { id: 'auto', label: 'Auto' },
    { id: 'sound', label: 'Sound Only' },
    { id: 'vibration', label: 'Vibration Only' },
    { id: 'both', label: 'Sound & Vibration' },
    { id: 'off', label: 'Disabled' },
  ];
  const localeOptions: { id: Locale; label: string }[] = [
    { id: 'en', label: 'English' },
    { id: 'el', label: 'Ελληνικά' },
  ];
  const formatOptions: { id: DateFormat; label: string }[] = [
    { id: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
    { id: 'DD MMM YYYY', label: 'DD MMM YYYY' },
    { id: 'DD.MM.YYYY', label: 'DD.MM.YYYY' },
    { id: 'MM/DD/YYYY', label: 'MM/DD/YYYY (US)' },
  ];
  const timeFormatOptions: { id: TimeFormat; label: string }[] = [
    { id: '24h', label: '24-hour' },
    { id: '12h', label: '12-hour (AM/PM)' },
  ];
  // Label for a feed's style-preview swatch, from the same options the edit
  // form's Style select shows.
  function feedStyleLabel(s: StyleVariant | undefined): string {
    const id = !s || s === 'none' ? '' : s;
    return calendarStyleOptions.find((o) => o.id === id)?.label ?? 'N/A';
  }
  const calendarStyleOptions: { id: StyleVariant | ''; label: string }[] = [
    { id: '', label: 'N/A' },
    { id: 'outline', label: 'Outline' },
    { id: 'bold', label: 'Bold' },
    { id: 'inverted', label: 'Solid' },
    { id: 'dashed', label: 'Dashed' },
    { id: 'muted', label: 'Muted' },
    { id: 'thin', label: 'Thin' },
    { id: 'striked', label: 'Striked' },
    { id: 'hidden', label: 'Hidden' },
  ];
  const categoryOptions: { id: FeedCategory; label: string }[] = [
    { id: 'none', label: 'Auto' },
    { id: 'events', label: 'Events' },
    { id: 'holidays', label: 'Holidays' },
    { id: 'observances', label: 'Observances' },
    { id: 'operations', label: 'Operations' },
    { id: 'announcements', label: 'Announcements' },
    { id: 'guests', label: 'Guests' },
    { id: 'travel-local', label: 'Travel (Local)' },
    { id: 'travel-international', label: 'Travel (International)' },
  ];
  const subLaneOptions: { id: SubLanes; label: string }[] = [
    { id: 'none', label: 'Compact' },
    { id: 'venue', label: 'Group By Venue' },
    { id: 'locale', label: 'Group By Locale' },
  ];
  const groupingOptions: { id: Grouping; label: string }[] = [
    { id: 'auto', label: 'Group & Combine' },
    { id: 'repeated', label: 'Group Repeated' },
    { id: 'similar', label: 'Combine Similar' },
    { id: 'separate', label: 'Show Separate' },
  ];
  const blockOptions: { id: Block; label: string }[] = [
    { id: 'none', label: 'N/A' },
    { id: 'global', label: 'Global' },
    { id: 'local', label: 'Local' },
    { id: 'off', label: 'No block' },
  ];

  // "Auto" type: detect the event type from the calendar title (travel types
  // included, since travel is now an ordinary type).
  // What "Auto" resolves the type to for the current form: the detected category,
  // defaulting to Events when nothing is detected. Drives the "Auto (Events)"
  // hint on the Type selector and the saved category below.
  const autoCategory = $derived.by<FeedCategory>(() => {
    const detected = detectFeedCategory(formName.trim() || formUrl.trim());
    return detected === 'none' ? 'events' : detected;
  });
  const autoTypeLabel = $derived(
    `Auto (${categoryOptions.find((o) => o.id === autoCategory)?.label ?? 'Events'})`,
  );

  // Resolve the chosen type: when "Auto" (none) is selected, infer from the
  // title (defaulting to Events); otherwise use the explicit type.
  function resolveCategory(): FeedCategory {
    return formCategory !== 'none' ? formCategory : autoCategory;
  }

  function onBackdropClick(e: MouseEvent): void {
    if (press.onBackdrop(e, e.currentTarget)) onClose();
  }

  function showFeedError(feed: CalendarFeed): void {
    const message = ui.feedErrors[feed.id];
    if (message) ui.errorModal = { feedId: feed.id, feedName: feed.name, message };
  }

  // Whether the primary zone is currently on its daylight (Summer) or standard
  // offset — drives the "Auto (Summer)" hint on the Daylight-saving selector.
  // null for zones that don't observe DST, so Auto stays unqualified there.
  const autoDstLabel = $derived.by(() => {
    const tz = config.timezone === 'local' ? resolveLocalTz() : config.timezone;
    const now = new Date();
    const auto = offsetMinutes(tz, now, 'auto');
    const summer = offsetMinutes(tz, now, 'on');
    const standard = offsetMinutes(tz, now, 'off');
    if (auto == null || summer == null || standard == null || summer === standard) return 'Auto';
    return auto === summer ? 'Auto (Summer)' : 'Auto (Standard)';
  });

  // What "Auto" currently resolves to on this device for the Look & Feel
  // selectors, mirroring the resolution App.svelte applies to the DOM.
  const autoSchemeLabel = $derived(viewport.prefersDark ? 'Auto (Dark)' : 'Auto (Light)');
  // Same "mode (what it resolved to)" idiom as Auto — Shake is a mode too, so it
  // names the flavor/scheme currently rolled. Also the clearest hint that the
  // option changes on its own, on every launch and on every shake.
  const flavorName = (f: string): string => f[0]!.toUpperCase() + f.slice(1);
  // Auto follows whatever the app calls its default flavor, so it names it the
  // same way the Scheme row's Auto names the OS preference.
  const autoPaletteLabel = 'Auto (' + flavorName(DEFAULT_PALETTE_FLAVOR) + ')';
  const shakePaletteLabel = $derived(
    ui.shakePalette ? 'Shake! (' + flavorName(ui.shakePalette) + ')' : 'Shake!',
  );
  const shakeSchemeLabel = $derived(
    ui.shakeScheme ? (ui.shakeScheme === 'dark' ? 'Shake! (Dark)' : 'Shake! (Light)') : 'Shake!',
  );
  const autoSpacingLabel = $derived(viewport.isDesktop ? 'Auto (Relaxed)' : 'Auto (Condensed)');
  // Tray resolves to the left panel on desktop and the bottom bar on mobile —
  // same breakpoints as spacing.
  const autoTrayLabel = $derived(viewport.isDesktop ? 'Auto (Left)' : 'Auto (Bottom)');
  const autoMotionLabel = $derived(
    viewport.prefersReducedMotion ? 'Auto (Disabled)' : 'Auto (Enabled)',
  );
  const autoHapticsLabel = $derived(canVibrate() ? 'Auto (Vibration)' : 'Auto (Sound)');

  function feedTzLabel(feed: CalendarFeed): string {
    const tz = effectiveFeedTz(feed.id);
    if (!tz) return '';
    const offset = formatUtcOffset(tz, new Date(), config.dst);
    return offset || '';
  }

  const categoryIconName = categoryIcon;

  function categoryLabelText(c: FeedCategory): string {
    if (c === 'events') return 'Events';
    if (c === 'holidays') return 'Holidays';
    if (c === 'observances') return 'Observances';
    if (c === 'operations') return 'Operations';
    if (c === 'guests') return 'Guests';
    if (c === 'announcements') return 'Announcements';
    if (c === 'travel-international') return 'Travel (International)';
    if (c === 'travel-local') return 'Travel (Local)';
    return '';
  }
</script>

<div
  class="backdrop"
  class:dismissing
  onpointerdown={press.down}
  onclick={onBackdropClick}
  onkeydown={(e) => { if (e.key === 'Escape') onClose(); }}
  role="presentation"
>
  <aside
    bind:this={panelEl}
    class="panel"
    class:dismissing
    aria-label="Settings"
    onpointerdown={onPanelPointerDown}
    onpointerup={onPanelPointerUp}
    onpointercancel={onPanelPointerCancel}
    ontransitionend={onPanelTransitionEnd}
    use:uiSizeGesture={{ onStep: stepFontSize, onPinchStart: onPanelPointerCancel }}
  >
    <header class="panel-header">
      <h2>Settings</h2>
      <IconButton icon="close" label="Close settings" variant="ghost" onclick={onClose} />
    </header>

    <div class="panel-body">
    <details class="group" bind:open={sections.look}>
      <summary><h3><Icon name="chevron-down" size={16} />Look &amp; Feel</h3></summary>
      <div class="group-body">
      <div class="field">
        <label for="palette-select">Flavor</label>
        <select id="palette-select" bind:value={config.palette}>
          {#each paletteOptions as p (p.id)}
            <option value={p.id}>{p.id === 'shake' ? shakePaletteLabel : p.id === 'auto' ? autoPaletteLabel : p.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="scheme-select">Scheme</label>
        <select id="scheme-select" bind:value={config.scheme}>
          {#each schemeOptions as s (s.id)}
            <option value={s.id}>{s.id === 'auto' ? autoSchemeLabel : s.id === 'shake' ? shakeSchemeLabel : s.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="spacing-select">Spacing</label>
        <select id="spacing-select" bind:value={config.spacing}>
          {#each spacingOptions as s (s.id)}
            <option value={s.id}>{s.id === 'auto' ? autoSpacingLabel : s.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="tray-side-select">Tray</label>
        <select id="tray-side-select" bind:value={config.traySide}>
          {#each traySideOptions as t (t.id)}
            <option value={t.id}>{t.id === 'auto' ? autoTrayLabel : t.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="next-events-select">Next Event</label>
        <select id="next-events-select" bind:value={config.nextEvents}>
          {#each nextEventsOptions as n (n.id)}
            <option value={n.id}>{n.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <span class="field-label">Font Size</span>
        <div class="segmented font-stepper" role="group" aria-label="Font size">
          <button
            type="button"
            class="segmented-btn"
            onclick={() => stepFontSize(-1)}
            disabled={config.fontSize <= FONT_SIZES[0]!}
            aria-label="Decrease font size"
          >−</button>
          <button
            type="button"
            class="segmented-value"
            data-default={config.fontSize === DEFAULT_FONT_SIZE ? 'true' : null}
            onclick={() => setFontSize(DEFAULT_FONT_SIZE)}
            title="Reset to default"
            aria-label="Reset font size to default"
            aria-live="polite"
          >{config.fontSize}px</button>
          <button
            type="button"
            class="segmented-btn"
            onclick={() => stepFontSize(1)}
            disabled={config.fontSize >= FONT_SIZES[FONT_SIZES.length - 1]!}
            aria-label="Increase font size"
          >+</button>
        </div>
      </div>
      <div class="field">
        <span class="field-label">Border</span>
        <div class="segmented" role="radiogroup" aria-label="Border">
          <button
            type="button"
            class="segmented-btn"
            role="radio"
            aria-checked={config.borderWeight === 'thin'}
            onclick={() => (config.borderWeight = 'thin')}
          >Thin</button>
          <button
            type="button"
            class="segmented-btn"
            role="radio"
            aria-checked={config.borderWeight === 'bold'}
            onclick={() => (config.borderWeight = 'bold')}
          >Bold</button>
        </div>
      </div>
      <div class="field">
        <label for="motion-select">Motion</label>
        <select id="motion-select" bind:value={config.motion}>
          {#each motionOptions as m (m.id)}
            <option value={m.id}>{m.id === 'auto' ? autoMotionLabel : m.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="haptics-select">Haptics</label>
        <select id="haptics-select" bind:value={config.haptics}>
          {#each hapticsOptions as b (b.id)}
            <option value={b.id}>{b.id === 'auto' ? autoHapticsLabel : b.label}</option>
          {/each}
        </select>
      </div>
      </div>
    </details>

    <details class="group" bind:open={sections.time}>
      <summary><h3><Icon name="chevron-down" size={16} />Time &amp; Date</h3></summary>
      <div class="group-body">
      <div class="field">
        <label for="locale-select">Language</label>
        <select id="locale-select" bind:value={config.locale}>
          {#each localeOptions as l (l.id)}
            <option value={l.id}>{l.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="format-select">Date Format</label>
        <select id="format-select" bind:value={config.dateFormat}>
          {#each formatOptions as f (f.id)}
            <option value={f.id}>{f.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="time-fmt-select">Time Format</label>
        <select id="time-fmt-select" bind:value={config.timeFormat}>
          {#each timeFormatOptions as f (f.id)}
            <option value={f.id}>{f.label}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="tz-select">Time Zone (Current)</label>
        <select id="tz-select" bind:value={config.timezone}>
          <option value="local">{formatAutoLabel(resolveLocalTz(), config.dst)}</option>
          {#each TZ_PINNED as tz (tz)}
            <option value={tz}>{formatTimezoneLabel(tz, config.dst)}</option>
          {/each}
          <hr />
          {#each TZ_REST as tz (tz)}
            <option value={tz}>{formatTimezoneLabel(tz, config.dst)}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="tz1-select">Time Zone #1</label>
        <select id="tz1-select" bind:value={config.timezone1}>
          {#each TZ_PINNED as tz (tz)}
            <option value={tz}>{formatTimezoneLabel(tz, config.dst)}</option>
          {/each}
          <hr />
          {#each TZ_REST as tz (tz)}
            <option value={tz}>{formatTimezoneLabel(tz, config.dst)}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="tz2-select">Time Zone #2</label>
        <select id="tz2-select" bind:value={config.timezone2}>
          {#each TZ_PINNED as tz (tz)}
            <option value={tz}>{formatTimezoneLabel(tz, config.dst)}</option>
          {/each}
          <hr />
          {#each TZ_REST as tz (tz)}
            <option value={tz}>{formatTimezoneLabel(tz, config.dst)}</option>
          {/each}
        </select>
      </div>
      <div class="field">
        <label for="dst-select">DST</label>
        <select id="dst-select" bind:value={config.dst}>
          <option value="auto">{autoDstLabel}</option>
          <option value="on">On (Summer)</option>
          <option value="off">Off (Standard)</option>
        </select>
      </div>
      <div class="field">
        <label for="past-months">Past Months</label>
        <input
          id="past-months"
          type="number"
          min="0"
          max="120"
          bind:value={config.pastMonths}
        />
      </div>
      <div class="field">
        <label for="future-months">Future Months</label>
        <input
          id="future-months"
          type="number"
          min="0"
          max="120"
          bind:value={config.futureMonths}
        />
      </div>
      <div class="field">
        <label for="morning-limit" class="icon-label">
          <Icon name="sun" size={13} />
          <span>Morning</span>
        </label>
        <input
          id="morning-limit"
          type="time"
          bind:value={config.morningLimit}
        />
      </div>
      <div class="field">
        <label for="evening-limit" class="icon-label">
          <Icon name="moon" size={13} />
          <span>Evening</span>
        </label>
        <input
          id="evening-limit"
          type="time"
          bind:value={config.eveningLimit}
        />
      </div>
      </div>
    </details>

    <details class="group" bind:open={sections.filters}>
      <summary class="section-head">
        <h3><Icon name="chevron-down" size={16} />Rules</h3>
        <button
          type="button"
          class="add-btn"
          onclick={(e) => { e.stopPropagation(); sections.filters = true; addRule(); }}
        >
          <Icon name="plus" size={14} />
          <span>Add</span>
        </button>
      </summary>
      <RulesEditor
        editingRuleId={editingRuleId}
        onEditingChange={(id) => (editingRuleId = id)}
        draftRule={draftRule}
        onCommitDraft={commitDraftRule}
        onDiscardDraft={discardDraftRule}
      />
    </details>

    <details class="group" bind:open={sections.calendars}>
      <summary class="section-head">
        <h3><Icon name="chevron-down" size={16} />Calendars</h3>
        <button
          type="button"
          class="add-btn"
          aria-pressed={addingNew}
          disabled={!online.value && !addingNew}
          title={!online.value ? 'Offline — cannot validate new calendar' : undefined}
          onclick={(e) => {
            e.stopPropagation();
            if (addingNew) clearForm();
            else {
              sections.calendars = true;
              startAdd();
            }
          }}
        >
          <Icon name="plus" size={14} />
          <span>Add</span>
        </button>
      </summary>
      <ul class="feeds" bind:this={listContainer}>
        {#if addingNew}
          <li data-feed-card={ADD_NEW_ID} data-active="true">
            <div class="feed-row">
              <span
                class="style-swatch"
                data-style={formStyle || 'none'}
                data-cal-color={formColor ?? null}
                data-block={swatchHatch(formBlock, formStyle || undefined)}
                title={feedStyleLabel(formStyle || undefined)}
              >K</span>
              {#if categoryIconName(formCategory)}
                <span class="kind-mark" title={categoryLabelText(formCategory)}>
                  <Icon name={categoryIconName(formCategory)!} size={14} />
                </span>
              {/if}
              <span class="feed-name-text new-label">NEW CALENDAR</span>
            </div>
            <form class="feed-edit" onsubmit={submitForm}>
              <div class="field-group">
                <div class="field">
                  <label for="new-form-url">URL</label>
                  <input
                    id="new-form-url"
                    type="url"
                    bind:value={formUrl}
                    onblur={lookUpName}
                    placeholder="https://… (blank for local)"
                  />
                </div>
                <div class="field">
                  <label for="new-form-name" title={formFeedName ? `The calendar calls itself “${formFeedName}”` : undefined}>Name{formFeedName ? '*' : ''}</label>
                  <input id="new-form-name" type="text" data-title-font bind:value={formName} placeholder={namePlaceholder} />
                </div>
                <div class="field">
                  <label for="new-form-tz">Time Zone</label>
                  <select id="new-form-tz" bind:value={formTimezone}>
                    <option value="">Auto</option>
                    {#each TZ_PINNED as tz (tz)}
                      <option value={tz}>{formatTzOption(tz, config.dst)}</option>
                    {/each}
                    <hr />
                    {#each TZ_REST as tz (tz)}
                      <option value={tz}>{formatTzOption(tz, config.dst)}</option>
                    {/each}
                  </select>
                </div>
              </div>
              <div class="field-group">
                <div class="field">
                  <label for="new-form-category">Type</label>
                  <select id="new-form-category" bind:value={formCategory}>
                    {#each categoryOptions as c (c.id)}
                      <option value={c.id}>{c.id === 'none' ? autoTypeLabel : c.label}</option>
                    {/each}
                  </select>
                </div>
                <div class="field">
                  <label for="new-form-style">Style</label>
                  <select id="new-form-style" bind:value={formStyle}>
                    {#each calendarStyleOptions as s (s.id)}
                      <option value={s.id}>{s.label}</option>
                    {/each}
                  </select>
                </div>
                <div class="field">
                  <label for="new-form-color">Color</label>
                  <select
                    id="new-form-color"
                    class="color-select"
                    data-color={formColor ?? null}
                    bind:value={formColor}
                  >
                    <option value={null}>N/A</option>
                    {#each CALENDAR_COLORS as c (c)}
                      <option value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
                    {/each}
                  </select>
                </div>
                <div class="field">
                  <label for="new-form-block">Block</label>
                  <select id="new-form-block" bind:value={formBlock}>
                    {#each blockOptions as b (b.id)}
                      <option value={b.id}>{b.label}</option>
                    {/each}
                  </select>
                </div>
              </div>
              <div class="field-group">
                <div class="field">
                  <label for="new-form-lanes">Lanes</label>
                  <select id="new-form-lanes" bind:value={formSubLanes}>
                    {#each subLaneOptions as o (o.id)}
                      <option value={o.id}>{o.label}</option>
                    {/each}
                  </select>
                </div>
                <div class="field">
                  <label for="new-form-grouping">Pills</label>
                  <select id="new-form-grouping" bind:value={formGrouping}>
                    {#each groupingOptions as o (o.id)}
                      <option value={o.id}>{o.label}</option>
                    {/each}
                  </select>
                </div>
              </div>
              <div class="form-actions feed-form-actions">
                <!-- Reserve the (empty) Delete slot so Cancel/Save keep the same
                     width and position they have in edit mode. -->
                <div class="action-group action-delete" aria-hidden="true"></div>
                <div class="action-group">
                  <button type="button" onclick={clearForm}>Cancel</button>
                  <button type="submit" class="primary">Add</button>
                </div>
              </div>
              {#if formError}<p class="error">{formError}</p>{/if}
            </form>
          </li>
        {/if}
        {#each displayFeeds as feed, i (feed.id)}
          <!-- While this feed's edit form is open, the header charms preview the
               form's (unsaved) Type / Style / Color so changes show live
               without being committed — the feed itself only updates on Save. -->
          {@const previewCategory = editingFeedId === feed.id ? formCategory : feed.category}
          {@const previewStyle = editingFeedId === feed.id ? formStyle || 'none' : feed.style ?? 'none'}
          {@const previewColor = (editingFeedId === feed.id ? formColor : feed.color) ?? null}
          {@const previewBlock = editingFeedId === feed.id ? formBlock : feed.block ?? 'none'}
          <li
            bind:this={feedRowEls[feed.id]}
            data-feed-card={feed.id}
            data-active={editingFeedId === feed.id ? 'true' : null}
            data-dragging={feedDnd.draggingId === feed.id ? 'true' : null}
            animate:flip={{ duration: reorderFlipDuration() }}
          >
            <div class="feed-row" data-local={isScratchpad(feed) ? 'true' : null}>
              <IconButton
                icon={feed.hidden ? 'eye-off' : 'eye'}
                label={(feed.hidden ? 'Enable ' : 'Disable ') + feed.name}
                variant="ghost"
                size={16}
                onclick={() => toggleHidden(feed)}
              />
              <span
                class="style-swatch"
                data-style={previewStyle}
                data-cal-color={previewColor}
                data-block={swatchHatch(previewBlock, previewStyle === 'none' ? undefined : previewStyle)}
                title={feedStyleLabel(previewStyle === 'none' ? undefined : previewStyle)}
              >K</span>
              {#if !isScratchpad(feed) && categoryIconName(previewCategory)}
                <span class="kind-mark" title={categoryLabelText(previewCategory)}>
                  <Icon name={categoryIconName(previewCategory)!} size={14} />
                </span>
              {/if}
              <button
                type="button"
                class="feed-name-btn"
                data-disabled={feed.hidden ? 'true' : null}
                onclick={() => (editingFeedId === feed.id ? clearForm() : startEdit(feed))}
                ondblclick={() => toggleHidden(feed)}
                aria-label={'Edit ' + feed.name + ' (double-tap to enable/disable)'}
                aria-expanded={editingFeedId === feed.id}
              >
                <span class="feed-name-text" data-title-font><CalendarName name={feed.name} /></span>
                {#if feedTzLabel(feed)}
                  <span class="feed-tz" data-mono>({feedTzLabel(feed)})</span>
                {/if}
              </button>
              {#if isScratchpad(feed)}
                {@const changed = laneExport.dirty[feed.id] === true}
                <span class="lane-export" data-changed={changed ? 'true' : null}>
                  <IconButton
                    icon="arrow-bar-down"
                    label={changed
                      ? 'Download this lane as an .ics file (changed since last export)'
                      : 'Download this lane as an .ics file'}
                    variant="ghost"
                    size={16}
                    onclick={() => exportLaneIcs(feed)}
                  />
                </span>
              {/if}
              <span class="feed-link-mark" style="width: {FEED_ERROR_ICON_PX}px">
                {#if isScratchpad(feed)}
                  <LocalBadge />
                {:else if ui.feedErrors[feed.id]}
                  <!-- A synced feed with a load error shows the error "?" (no
                       border) in place of the chain icon. -->
                  <button
                    type="button"
                    class="link-error-btn"
                    aria-label={'Failed to load ' + feed.name}
                    title="Show error"
                    onclick={() => showFeedError(feed)}
                  >
                    <Icon name="help" size={FEED_ERROR_ICON_PX} />
                  </button>
                {:else}
                  <LocalBadge linked />
                {/if}
              </span>
              <button
                type="button"
                class="drag-handle"
                aria-label={'Drag to reorder ' + feed.name + ' (position ' + (i + 1) + ')'}
                title="Drag to reorder"
                onpointerdown={(e) => feedDnd.startDrag(e, feed.id)}
              >{feedDnd.draggingId ? feedDnd.frozenNumberOf(feed.id) : i + 1}</button>
            </div>
            {#if editingFeedId === feed.id}
              {@const isDraft = feed.id === SCRATCHPAD_FEED_ID}
              <form class="feed-edit" onsubmit={submitForm}>
                <div class="field-group">
                  {#if !isScratchpad(feed)}
                    <div class="field">
                      <label for="form-url-{feed.id}">URL</label>
                      <input
                        id="form-url-{feed.id}"
                        type="url"
                        bind:value={formUrl}
                        placeholder="https://…"
                        disabled={feed.source.kind !== 'user'}
                      />
                    </div>
                  {/if}
                  <div class="field">
                    <label for="form-name-{feed.id}" title={formFeedName ? `The calendar calls itself “${formFeedName}”` : undefined}>Name{formFeedName ? '*' : ''}</label>
                    <input id="form-name-{feed.id}" type="text" data-title-font bind:value={formName} placeholder={namePlaceholder} />
                  </div>
                  <div class="field">
                    <label for="form-tz-{feed.id}">Time Zone</label>
                    <select id="form-tz-{feed.id}" bind:value={formTimezone}>
                      <option value=""
                        >{formatAutoLabel(events.tzByFeed[feed.id] ?? null, config.dst)}</option>
                      {#each TZ_PINNED as tz (tz)}
                        <option value={tz}>{formatTzOption(tz, config.dst)}</option>
                      {/each}
                      <hr />
                      {#each TZ_REST as tz (tz)}
                        <option value={tz}>{formatTzOption(tz, config.dst)}</option>
                      {/each}
                    </select>
                  </div>
                </div>
                <div class="field-group">
                  {#if !isScratchpad(feed)}
                    <div class="field">
                      <label for="form-category-{feed.id}">Type</label>
                      <select id="form-category-{feed.id}" bind:value={formCategory}>
                        {#each categoryOptions as c (c.id)}
                          <option value={c.id}>{c.id === 'none' ? autoTypeLabel : c.label}</option>
                        {/each}
                      </select>
                    </div>
                  {/if}
                  <div class="field">
                    <label for="feed-style-{feed.id}">Style</label>
                    <select id="feed-style-{feed.id}" bind:value={formStyle}>
                      {#each calendarStyleOptions as s (s.id)}
                        <option value={s.id}>{s.label}</option>
                      {/each}
                    </select>
                  </div>
                  <div class="field">
                    <label for="feed-color-{feed.id}">Color</label>
                    <select
                      id="feed-color-{feed.id}"
                      class="color-select"
                      data-color={formColor ?? null}
                      bind:value={formColor}
                    >
                      <option value={null}>N/A</option>
                      {#each CALENDAR_COLORS as c (c)}
                        <option value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>
                      {/each}
                    </select>
                  </div>
                  <div class="field">
                    <label for="form-block-{feed.id}">Block</label>
                    <select id="form-block-{feed.id}" bind:value={formBlock}>
                      {#each blockOptions as b (b.id)}
                        <option value={b.id}>{b.label}</option>
                      {/each}
                    </select>
                  </div>
                </div>
                <div class="field-group">
                  <div class="field">
                    <label for="form-lanes-{feed.id}">Lanes</label>
                    <select id="form-lanes-{feed.id}" bind:value={formSubLanes}>
                      {#each subLaneOptions as o (o.id)}
                        <option value={o.id}>{o.label}</option>
                      {/each}
                    </select>
                  </div>
                  <div class="field">
                    <label for="form-grouping-{feed.id}">Pills</label>
                    <select id="form-grouping-{feed.id}" bind:value={formGrouping}>
                      {#each groupingOptions as o (o.id)}
                        <option value={o.id}>{o.label}</option>
                      {/each}
                    </select>
                  </div>
                </div>
                <div class="form-actions feed-form-actions">
                  <div class="action-group action-delete">
                    <ConfirmButton
                      bind:state={deleteFeedState}
                      label={isDraft ? 'Clear' : 'Delete'}
                      variant="delete"
                      height={32}
                      hpad="0.6em"
                      grow
                      disabled={isDraft ? false : !isDeletableFeed(feed)}
                      disabledTitle="This calendar can’t be deleted"
                      doneTitle={isDraft ? 'Tap to undo clear' : 'Tap to undo deletion'}
                      onCommit={() => (isDraft ? clearDraftLane() : commitRemoveFeed(feed.id))}
                    />
                  </div>
                  <div class="action-group">
                    <button
                      type="button"
                      onclick={clearForm}
                      disabled={deleteFeedState === 'done' || deleteFeedState === 'undo'}
                    >Cancel</button>
                    <button
                      type="submit"
                      class="primary"
                      disabled={deleteFeedState === 'done' || deleteFeedState === 'undo'}
                    >Save</button>
                  </div>
                </div>
              </form>
            {/if}
          </li>
        {/each}
      </ul>
    </details>

    <section>
      <h3>Refresh interval</h3>
      <div class="segmented" role="radiogroup" aria-label="Refresh interval">
        {#each REFRESH_INTERVAL_OPTIONS as ms (ms)}
          {@const minutes = Math.round(ms / 60000)}
          <button
            type="button"
            class="segmented-btn"
            role="radio"
            aria-checked={config.refreshIntervalMs === ms}
            onclick={() => (config.refreshIntervalMs = ms)}
          >{minutes >= 60 ? minutes / 60 + 'h' : minutes + 'm'}</button>
        {/each}
      </div>
    </section>

    <section>
      <h3>Fetch calendars</h3>
      <div class="segmented" role="radiogroup" aria-label="Fetch calendars">
        {#each feedFetchOptions as o (o.id)}
          <button
            type="button"
            class="segmented-btn"
            role="radio"
            aria-checked={config.feedFetch === o.id}
            onclick={() => (config.feedFetch = o.id)}
          >{o.label}</button>
        {/each}
      </div>
    </section>

    <section>
      <h3>Configuration</h3>
      <ConfigActions onReset={clearForm} />
    </section>

    <footer class="settings-footer">
      <div>
        <button type="button" class="version-link" title="What’s New" onclick={() => (ui.whatsNewOpen = true)}>v{__APP_VERSION__}</button> ·
        <a href={__APP_HOMEPAGE__} target="_blank" rel="noopener noreferrer">heracl.es/kalendes</a>
      </div>
      <div class="credit">Dialectic Acheiropoieton of<br />Heracles Papatheodorou and Claude</div>
    </footer>
    </div>
  </aside>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    background: var(--backdrop-dim);
    backdrop-filter: blur(2px);
    z-index: var(--z-panel);
    display: flex;
    justify-content: flex-end;
    transition: background var(--dur-ui) ease-in, backdrop-filter var(--dur-ui) ease-in;
  }
  .backdrop.dismissing {
    background: rgba(0, 0, 0, 0);
    backdrop-filter: blur(0);
  }
  .panel {
    width: min(360px, 100vw);
    height: 100dvh;
    background: var(--paper-color);
    border-left: var(--border-w) solid var(--ink-color);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    overflow: hidden;
    /* Reserve horizontal drags for the swipe-to-dismiss so Chrome delivers them
       as pointer events (with the scrollable .panel-body inside, a bare
       touch-action: auto lets Blink claim the drag for scroll and fire
       pointercancel, killing the gesture). Vertical still scrolls the body. */
    touch-action: pan-y;
    transition: transform var(--dur-ui) ease-in, opacity var(--dur-ui) ease-in;
  }
  .panel.dismissing {
    transform: translateX(100%);
    opacity: 0;
  }
  .panel-body {
    flex: 1 1 auto;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* No top padding: sticky section summaries pin flush under the panel header
       with no gap for scrolled content to peek through. The initial breathing
       room is restored as a scroll-away margin on the first section. */
    padding: 0 1em 2em;
    display: flex;
    flex-direction: column;
    gap: 1.25em;
    box-sizing: border-box;
  }
  .panel-body > :first-child {
    margin-top: 1em;
  }
  /* A section after a closed one sits at half the space (the panel's 1.25em gap
     plus the closed section's own 0.6em row gap, which it no longer keeps): a
     stack of headers reads as one list, not spaced-out blocks. The space hangs
     on the section above only, so a header never moves when its own section is
     opened or closed. */
  .panel-body > details.group:not([open]) {
    gap: 0;
  }
  .panel-body > details.group:not([open]) + details.group {
    margin-top: -0.325em;
  }
  .settings-footer {
    margin-top: auto;
    padding: 4px;
    font-size: var(--fs-11);
    color: var(--ink-muted);
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 0.3em;
    user-select: none;
  }
  .settings-footer::before {
    content: '* * *';
    letter-spacing: 0.4em;
    color: var(--ink-muted);
    padding-bottom: 8px;
  }
  .settings-footer a {
    color: inherit;
  }
  .version-link {
    font: inherit;
    color: inherit;
    padding: 0;
    border: 0;
    background: none;
    text-decoration: underline;
    cursor: pointer;
  }
  .version-link:hover {
    color: var(--accent-color);
  }
  .version-link:focus-visible {
    color: var(--link-color);
  }
  .settings-footer .credit {
    font-style: italic;
  }
  .form-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4em;
    margin-top: 0.4em;
  }
  .form-actions .action-group {
    display: flex;
    align-items: center;
    flex: 1 1 0;
    min-width: 0;
    gap: 0.4em;
  }
  /* The action row sits under the fields, leaving the label column empty: Delete,
     Cancel and Save take a third of the field column each. In add mode the Delete
     slot is an empty reserved spacer, so Cancel/Save keep their place. */
  .form-actions {
    padding-left: calc(var(--form-label-w) + 0.4em);
  }
  .form-actions .action-delete {
    flex: 1 1 0;
  }
  .form-actions .action-group:last-child {
    flex: 2 1 0;
  }
  .form-actions button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: 1 1 0;
    min-width: 0;
    /* The card's fields and segmented buttons are 32px too. */
    height: 32px;
    padding: 0 0.6em;
    border: var(--btn-border-w) solid var(--ink-color);
    background: var(--paper-color);
    color: var(--ink-color);
    font-size: var(--fs-12);
    text-transform: uppercase;
    cursor: pointer;
  }
  .form-actions button:not(.primary) {
    flex: 1 1 0;
  }
  .form-actions button.primary {
    flex: 1 1 0;
  }
  .feed-edit input[type='text']:focus,
  .feed-edit input[type='url']:focus {
    outline: 2px solid var(--accent-color);
    outline-offset: -1px;
    border-color: var(--accent-color);
  }
  .panel-header {
    flex: 0 0 auto;
    display: flex;
    justify-content: space-between;
    align-items: center;
    border-bottom: var(--border-w) solid var(--ink-color);
    height: var(--toolbar-h);
    padding: 0 1em;
    margin: 0;
    background: var(--paper-color);
    z-index: 1;
  }
  h2 {
    margin: 0;
    font-size: 1.1em;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    user-select: none;
  }
  h3 {
    margin: 0 0 0.6em 0;
    font-size: 0.85em;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--ink-color);
    font-weight: 600;
    user-select: none;
  }
  section {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.6em;
  }
  details.group {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.6em;
  }
  /* Fields live in their own flex container so the gap falls between them.
     A <details>'s open content is wrapped by Chrome in an anonymous box, so a
     gap on details.group itself would only space the summary from that box, not
     the fields within it (Firefox has no such box — hence the inconsistency). */
  .group-body {
    display: flex;
    flex-direction: column;
    gap: 0.6em;
  }
  details.group > summary {
    cursor: pointer;
    list-style: none;
    display: flex;
    align-items: center;
    gap: 0.4em;
    /* Every section header is the same height: the inner row is pinned to the Add
       button's height (content-box so the em padding still tracks the font-size
       setting), so headers with and without an Add button match. */
    min-height: 26px;
    box-sizing: content-box;
    /* Pin the section heading under the panel header while its body scrolls. The
       top padding lifts the pinned text off the panel header (the opaque paper
       background covers it, so no scrolled content peeks through). */
    position: sticky;
    top: 0;
    z-index: 3;
    background: var(--paper-color);
    /* Symmetric padding lifts the text off the panel header when pinned and keeps
       the (Rules/Calendars) Add button clear of the bottom rule. The bottom
       border is always reserved (transparent) so toggling it on when stuck causes
       no reflow. */
    padding-top: 0.4em;
    padding-bottom: 0.4em;
    border-bottom: var(--border-w) dashed transparent;
  }
  /* Only while actually pinned (data-stuck, set imperatively by the
     IntersectionObserver) does the dashed rule show, separating the heading from
     the rows scrolling under it. :global keeps Svelte from stripping the selector
     as "unused" — the class is unique to this component, so it never leaks. */
  :global(details.group > summary[data-stuck]) {
    border-bottom-color: var(--ink-color);
  }
  details.group > summary::-webkit-details-marker {
    display: none;
  }
  details.group > summary h3 {
    margin: 0;
    display: flex;
    align-items: center;
  }
  /* Disclosure marker: the thin chevron icon, pointing right when closed and
     rotating about its own center to point down when open. An icon instead of
     a unicode glyph, so it centers exactly against the header text via the
     flex row. The app-wide reduced-motion rule neutralizes the transition. */
  details.group > summary h3 :global(.icon) {
    margin-right: 0.3em;
    transform: rotate(-90deg);
    transform-origin: 50% 50%;
    transition: transform var(--dur-ui) ease;
  }
  details.group[open] > summary h3 :global(.icon) {
    transform: rotate(0deg);
  }
  .field {
    display: grid;
    /* Label column in em so it grows with the font setting (a fixed px column
       clips longer labels at 18/20px). Kept narrow so the controls get the
       width — labels are short. */
    grid-template-columns: 7em 1fr;
    align-items: center;
    gap: 0.6em;
  }
  /* In a calendar's edit form, a narrow label column (--form-label-w, shared
     with the rule form); the action row below starts after it. */
  .feed-edit .field {
    grid-template-columns: var(--form-label-w) 1fr;
    column-gap: 0.4em;
  }
  .feed-edit .field label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .field label,
  .field .field-label {
    font-size: var(--fs-13);
    color: var(--ink-color);
    user-select: none;
  }
  .field label.icon-label {
    display: inline-flex;
    align-items: center;
    gap: 0.35em;
  }
  .field input,
  .field select {
    /* Height in em so the box grows with the font setting — a fixed 32px clips
       the (root-sized) input text at 18/20px. The global 0.3em/0.5em padding
       already scales, so the text keeps its breathing room at every size. */
    min-height: 2.25em;
    width: 100%;
    box-sizing: border-box;
  }
  .feeds {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .feeds li {
    transition: background var(--dur-ui) ease;
    /* scroll-margin is set inline when a card is scrolled to
       (scrollIntoViewBelowHeading): it clears the pinned section heading. */
  }
  .feeds li + li {
    border-top: var(--border-w) solid var(--ink-color);
  }
  /* A row with an outline (being edited, or dragged in accent) and the row right
     after it drop their ink top border to transparent — the border stays (no
     width change, so nothing shifts) but never clashes with the outline. */
  .feeds li[data-active='true'] + li,
  .feeds li[data-active='true'],
  .feeds li[data-dragging='true'] + li,
  .feeds li[data-dragging='true'] {
    border-top-color: transparent;
  }
  .feeds li[data-active='true'] {
    outline: 2px solid var(--ink-color);
    outline-offset: -2px;
  }

  .feed-row {
    display: flex;
    align-items: center;
    gap: 0.3em;
    padding: 6px 8px;
  }
  /* Drag handle — the row's order number, bare; the whole row is
     reordered by it (pointer-based, so it works on touch). touch-action:none
     keeps a touch-drag from scrolling. The number only renumbers after a drop
     (the reorder is deferred), so it stays put while dragging. */
  .drag-handle {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--ink-muted);
    font-size: var(--fs-12);
    font-variant-numeric: tabular-nums;
    line-height: 1;
    cursor: grab;
    touch-action: none;
    flex-shrink: 0;
  }
  .drag-handle:active {
    cursor: grabbing;
  }
  /* The grabbed row is shown live at the drop position (the list previews the new
     order) and renders entirely in accent — outline, name, tz, and its order
     badge — so it reads as the moving item until the drop commits. */
  .feeds li[data-dragging='true'] {
    position: relative;
    z-index: 2;
    background: var(--paper-color);
    outline: 2px solid var(--accent-color);
    outline-offset: -2px;
    color: var(--accent-color);
  }
  .feeds li[data-dragging='true'] .feed-name-text,
  .feeds li[data-dragging='true'] .feed-name-btn,
  .feeds li[data-dragging='true'] .feed-tz {
    color: var(--accent-color);
  }
  .feeds li[data-dragging='true'] .drag-handle {
    color: var(--accent-color);
  }
  /* The "K" style-preview swatch (border + glyph) and the enable/disable eye also
     go accent while dragging, so the whole row reads as the moving item. */
  .feeds li[data-dragging='true'] .style-swatch {
    border-color: var(--accent-color);
    color: var(--accent-color);
  }
  .feeds li[data-dragging='true'] :global(.icon-button) {
    color: var(--accent-color);
  }
  .feed-name-btn {
    flex: 1;
    min-width: 0;
    display: inline-flex;
    align-items: baseline;
    gap: 0.4em;
    overflow: hidden;
    font-size: var(--fs-13);
    text-align: left;
    background: transparent;
    border: var(--border-w) solid transparent;
    color: inherit;
    padding: 4px 6px;
    cursor: pointer;
  }
  .feed-name-btn:hover .feed-name-text,
  .feed-name-btn:focus-visible .feed-name-text {
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  /* An open calendar's name stays plain: the outline already marks it. */
  .feeds li[data-active='true'] .feed-name-btn:not([data-disabled='true']) .feed-name-text {
    text-decoration: none;
  }
  .feed-name-btn[data-disabled='true'] .feed-name-text {
    text-decoration: line-through;
    text-decoration-color: var(--ink-muted);
    color: var(--ink-muted);
  }
  .feed-name-text {
    font-family: var(--name-font);
    font-size: var(--name-size);
    font-size-adjust: var(--name-x-height);
    font-style: italic;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 0 1 auto;
  }
  .feed-tz {
    font-size: var(--fs-11);
    color: var(--ink-muted);
    flex-shrink: 0;
  }
  .feed-edit {
    padding: 8px 8px 10px 8px;
    border-top: var(--border-w) dashed var(--ink-color);
    display: flex;
    flex-direction: column;
    gap: 0.6em;
  }
  /* The calendar's fields in three runs — where it comes from (URL, Name,
     Time Zone), how its events look (Type, Style, Color, Block), how its row
     lays them out (Lanes, Pills) — parted by a dashed ink rule, no
     headings, so the form stays as short as it was. */
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 0.6em;
  }
  .field-group + .field-group {
    border-top: 1px dashed var(--ink-color);
    padding-top: 0.6em;
  }
  .new-label {
    font-size: var(--fs-13);
    color: var(--ink-muted);
    padding: 4px 6px;
  }
  .section-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.4em;
  }
  .section-head h3 {
    margin: 0;
  }
  .add-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.3em;
    height: 26px;
    padding: 0 0.6em;
    border: var(--btn-border-w) solid var(--ink-color);
    background: var(--paper-color);
    color: var(--ink-color);
    font-size: var(--fs-12);
    cursor: pointer;
  }
  .add-btn[aria-pressed='true'] {
    background: var(--ink-color);
    color: var(--paper-color);
  }
  .add-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
    border-style: dashed;
  }
  .color-select[data-color='peach'] { background: var(--cal-peach-bg); }
  .color-select[data-color='amber'] { background: var(--cal-amber-bg); }
  .color-select[data-color='mint'] { background: var(--cal-mint-bg); }
  .color-select[data-color='teal'] { background: var(--cal-teal-bg); }
  .color-select[data-color='sky'] { background: var(--cal-sky-bg); }
  .color-select[data-color='lavender'] { background: var(--cal-lavender-bg); }
  .kind-mark {
    color: var(--ink-color);
    display: inline-flex;
  }
  /* Link/unlink indicator gets its own slot just before the up/down controls so
     it lines up in a column across rows (rather than being clipped inside the
     overflow-hidden name button). */
  /* "Changed since last export" (this session): a small accent dot on the
     lane's download button. */
  .lane-export {
    position: relative;
    display: inline-flex;
  }
  .lane-export[data-changed='true']::after {
    content: '';
    position: absolute;
    top: 2px;
    right: 2px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--accent-color);
    pointer-events: none;
  }
  .feed-link-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    /* Its width (inline) is FEED_ERROR_ICON_PX, so the slot keeps its size
       whether it holds the chain icon or the error "?". */
  }
  /* A synced feed's load-error "?" sits in the chain-icon slot — accent, but with
     no border/box (unlike the deletable-feed controls). */
  .link-error-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--accent-color);
    cursor: pointer;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 0.6em;
  }
  .segmented {
    display: flex;
    width: 100%;
  }
  .segmented-btn {
    flex: 1 1 0;
    min-width: 0;
    height: 32px;
    padding: 0 0.9em;
    border: var(--btn-border-w) solid var(--ink-color);
    border-radius: 0;
    background: var(--paper-color);
    color: var(--ink-color);
    cursor: pointer;
    font-size: var(--fs-12);
  }
  .segmented-btn + .segmented-btn {
    border-left-width: 0;
  }
  .segmented-btn:first-of-type {
    border-top-left-radius: var(--btn-radius);
    border-bottom-left-radius: var(--btn-radius);
  }
  .segmented-btn:last-of-type {
    border-top-right-radius: var(--btn-radius);
    border-bottom-right-radius: var(--btn-radius);
  }
  .segmented-btn[aria-checked='true'] {
    background: var(--ink-color);
    color: var(--paper-color);
  }
  .segmented-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .segmented-value {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: center;
    height: 32px;
    padding: 0 0.9em;
    border: var(--btn-border-w) solid var(--ink-color);
    border-left-width: 0;
    border-right-width: 0;
    border-radius: 0;
    background: var(--paper-color);
    color: var(--ink-color);
    cursor: pointer;
    font-size: var(--fs-12);
  }
  /* Font stepper: keep the value cell fully bordered so it stays crisp even
     when the adjacent −/+ are disabled (faded); drop their touching borders. */
  .font-stepper .segmented-value {
    border-left-width: var(--btn-border-w);
    border-right-width: var(--btn-border-w);
    /* An equal third with −/+, never narrower than its "20px". */
    flex: 1 1 0;
    min-width: max-content;
  }
  .font-stepper .segmented-btn:first-of-type {
    border-right-width: 0;
  }
  .font-stepper .segmented-btn:last-of-type {
    border-left-width: 0;
  }
  .font-stepper .segmented-value[data-default='true'] {
    background: var(--ink-color);
    color: var(--paper-color);
  }
  .error {
    margin: 0;
    color: var(--accent-color);
    font-size: var(--fs-12);
  }
  @media (max-width: 640px) {
    .panel {
      width: 100vw;
    }
  }
</style>
