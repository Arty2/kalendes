# /kalendes

A timeline view for your iCal feeds.

- **Project page** — https://heracl.es/kalendes
- **Live instance** — https://kalendes.vercel.app

*Kalendes* (Greek καλένδες, from Latin *Kalendae*) were the first day of each month in the Roman calendar — the day the month's days were called out and debts logged in the *kalendarium*, the account-book that gives us the word "calendar," fell due. The Greeks kept no Kalends of their own, so *at the Greek Kalendes* — Latin *ad Kalendas Graecas*, Greek *στις ελληνικές καλένδες* — became a byword for **never**, a date that never comes.

## What it does

Shows your calendars side-by-side as horizontal rows along a continuous timeline. Pinch-zoom from a single month out to two years, or drop into a **1-week hour grid** (1W) for a Google-Calendar-style day-by-day view across two timezones. Built for spotting overlap and travel across multiple feeds at once. Black-on-paper, e-ink friendly. Reads any ICS feed (Google, iCloud, Outlook, Fastmail, Nextcloud).

Tap a date header to drop the day marker there; **double-tap** to zoom into it — a week number (1M / 3M / 6M) or a day (1M) opens that week in 1W, a month (3M and up) opens it in 1M.

## How it works

`/kalendes` is a static Svelte 5 + Vite app. It reads iCal feeds straight from their hosts where they allow it, otherwise through a tiny Vercel proxy (see [Privacy](#privacy)), parses them with `ical.js`, and renders pills with a custom lane-assignment layout. Find-and-replace rules let you rename, recolour, and filter events. Each calendar carries a type (None / Events / Holidays / Observances / Operations / Announcements / Guests) and an optional travel tag (international or local). Settings, feeds, and rules live in `localStorage` and move between devices via [share links](#share-links) or the paste-config flow. Calendars can also be imported from `.ics` files into local, editable lanes (see [Import & export](#import--export)). Offline-first: a service worker caches the shell, and events are cached locally for instant display on load, with background refresh.

## Week view (1W)

The **1W** toolbar button (left of the zoom row) switches into a week grid: days as columns, hours down the side, all feeds merged onto one surface. It sits outside the pinch/wheel zoom progression and is toggled on its own — tap **1W** again to return to the previous zoom, or **double-tap** it to clear the day marker and jump back to today.

- **Two timezones side-by-side** — the frozen left gutter shows the hour axis for the two zones set in Settings (top/bottom), plus your local zone when it differs. Country codes label each in the header corner, and the live local time rides the now-line.
- **Day/night shading** — the working-hours window (Time & date → morning/evening limits) is drawn per zone: the page colour marks where *both* zones are working (the overlap), a light tint where one is off, a darker tint where both are off. Dashed lines mark each zone's morning/evening edges; sun/moon glyphs sit in the gutter.
- **The day marker is shared across zooms** — set it by clicking a date header (in any view); switching between the timeline and 1W keeps it in view.
- **Navigation & editing** — arrow keys move a focus ring between events and days (Enter opens, Shift+Enter selects); double-click an empty slot to draft an hour-long event there, or drag down the slot to set its length (on touch, hold first, then drag; let go without dragging for an hour); drag a local event to [reschedule](#rescheduling-local-events) it; double-click an event to copy its details; a mouse hover shows a crosshair with the exact time. It opens each session with the whole day in view; pinch or Ctrl/⌘-scroll changes the row height. Horizontal scroll is bounded by the past/future-months setting.
- **Overlaps and long events** — an event that starts half an hour or more after one it overlaps is drawn over it, indented a step, so both titles stay readable; events starting together share the column side by side. A timed event running over several days shows on each of them.
- **Long events keep their name in view** — an event 10 hours or longer pins its title under the header while you scroll the hours past it.
- **Busy all-day strip** — a week with many all-day events caps the strip at a few rows, with a **+N** under each crowded day; tap it to show every row, and the **…** left in its place to fold them back. A bar crowded out of the capped strip still shows on the days it has to itself, with a dashed, square edge where it is cut short.

## Event details

On the timeline, days of the same event — titles that differ only in case, accents or punctuation count as the same — run together into one bar with a ×N count. Short events (timed, under four hours) also count as the same when their titles agree up to a separator — `:`, `|`, `(` or a spaced dash — so `Fair: setup` and `Fair (day 2)` run together as `Fair`; each keeps its own title on its card. Tapping any event opens a detail card: its title, the date with the localized weekday (a single day inline, a multi-day span on its own row), start/end times and duration, location, and description, with a link to the event's own page when its feed gives one (`URL`). Side arrows down each edge page prev/next through that calendar's events without leaving the card, and a **{ }** toggle reveals the raw iCal with any matching find-and-replace rules highlighted in the rule's own style. When the event's calendar runs on another timezone than yours (set on the calendar, or read from its feed), a fainter line under the times gives the event's own — `20:00 — 21:00 JST · Tokyo, JP`, with `+1D` when that lands on another day, or just the zone for an all-day event. The **{ }** button shows how many rules apply to the event in place of its `#`, and rounds its corner like the event's pill when any do. Draft and imported events gain an **Edit** button (Cancel or the back gesture returns to the card, as it does from the raw view); every event can be downloaded as `.ics` or copied. A bar or pill that combines several events lists them under a **⊞** line on its card (`5 days combined`, or `events` when a day holds several); tap a line to show that one. A quick mouse-hover shows the same summary as a lightweight preview.

Events a feed marks as **cancelled** (`STATUS:CANCELLED`) are drawn struck through, unless a rule gives them a style of its own, and the card says so. They never hatch a day, whatever the calendar's Block setting, though a rule's own Block still applies; the flag carries through `.ics` import and export of local lanes.

## Quick add

**c**, the **+** on the Draft row, or a click on an empty 1W slot opens the event form. Its title doubles as a one-line quick entry: type `Lunch w/ Ana fri 13-14 @Taverna` and the date, times and location fill in as you type; Save keeps `Lunch w/ Ana` as the title. Repeating events imported from an `.ics` file edit as one: a change applies to every repeat; to skip one day, select that one and delete it in the tray. Dragging one repeat moves just that one, as a separate event.

| Type | Examples | Notes |
| --- | --- | --- |
| Day | `today`, `tomorrow` (`tmr`), `yesterday` | |
| Weekday | `fri`, `friday`, `next fri`, `this fri` | `fri` is the coming Friday, today included; `next fri` the one after |
| Date | `2026-10-09`, `9/10`, `9.10`, `9.10.27` | day and month follow your date format (`MM/DD/YYYY` reads `10/9`) |
| Date by name | `9 oct`, `oct 9th`, `oct 9th 2027` | a past day without a year rolls to next year |
| Offset | `+3d`, `-2w`, `+1m`, `+1y`, `in 3 days`, `next week` | from today |
| Time | `13:00`, `1pm`, `10:30am`, `at 3`, `noon`, `midnight` | a bare number needs `at`; `at 1` to `at 6` read as afternoon |
| Time range | `13-14`, `9:30–11`, `1-2pm`, `9-5`, `10am - 12pm`, `14:00 to 15:30` | a bare `6-8` reads as evening and `9-5` as 9:00–17:00; `22:00-01:00` ends the next day |
| Length | `for 30m`, `for 2h`, `for 1h30`, `for 90 min` | after a start time; one hour otherwise |
| Place | `@Taverna Plaka`, `@ Cafe Nikos` | everything after `@`, minus any date or time in it |

A time makes the event timed; a date alone keeps the form's kind — all-day, or timed when you opened it from a 1W slot. Fields the title is filling are drawn in the accent colour. They stay editable: change one by hand and it stops following the title, and the title keeps those words. Editing an existing event leaves the title alone.

## Search

<kbd>/</kbd> opens the search bar. It matches titles, notes and locations, both as a feed sent them and as your rules rename them, across every calendar that isn't hidden — a collapsed calendar shows its match count on its row and opens when you step onto one of its matches. Upcoming events only, unless the clock button includes the past.

| Operator | Example | Matches |
| --- | --- | --- |
| `in:` (or `cal:`) | `in:work`, `in:"Team calendar"` | calendars whose name contains the text; repeat for any of several |
| `loc:` (or `location:`) | `loc:athens` | events whose location contains the text; repeat for all of them |
| `after:` (or `from:`) | `after:2026-11`, `after:fri` | events starting on or after that day |
| `before:` (or `until:`) | `before:2027-01-15`, `before:+2w` | events starting before that day |
| `"…"` | `"weekly planning"` | the exact words, in title, notes or location |

Operators combine with plain words (`dentist in:home after:2026-11`) or stand alone to list everything they match. Their dates take every [quick add](#quick-add) date form, plus a bare month or year (`2027-03`, `march`, `2027`); `after:` or `before:` also lifts the upcoming-only limit.

- **Mark a span to scope it** — while the day marker spans several days, only events in those days match; the count shows the span's length.
- **Go to a date** — a query that is just a date (`2027-03`, `march`, `9 oct`, `next fri`, `+2w`) shows the date in place of the count; a pause in typing scrolls there, and <kbd>Enter</kbd> also marks that day. Likewise a pause scrolls to the first upcoming match, and <kbd>Enter</kbd> opens its collapsed row.
- **Select every match** — the checkbox adds all matches to the [tray](#events-tray), to copy, download or move together; once they are all selected it shows checked, and tapping it again deselects them.

## Rescheduling local events

Events in local lanes (the Draft and imported `.ics`) can be dragged to a new date; events from URL feeds stay read-only, since the next refresh would overwrite any change.

- **Timeline zooms** — drag a pill to move it by whole days (a timed event keeps its clock time); drag the left or right edge of an all-day pill to resize it.
- **1W** — drag a timed event across days and hours (snapping to 15 minutes), or its bottom edge to change its duration. Dropping a timed event on the all-day strip makes it all-day; dropping an all-day event on the hour grid gives it a one-hour slot.
- A dashed ghost and a live readout show where the event will land. **Esc** cancels. On touch, hold the event first, then drag; a quick swipe still scrolls, and a hold released without moving selects the event as before.
- Moves happen on the wall clock of the display timezone, so an event moved across a daylight-saving change keeps its time.
- From the keyboard: <kbd>Alt</kbd> <kbd>←</kbd>/<kbd>→</kbd> moves the focused local event a day; in 1W <kbd>Alt</kbd> <kbd>↑</kbd>/<kbd>↓</kbd> moves it 15 minutes.
- After each move or resize the tray says what changed, with an **UNDO** button; <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Z</kbd> undoes too. Several moves undo one at a time, newest first, the bar naming the next one each time. It stays until you do something else — tap elsewhere, press another key, or **CANCEL** — and the undo history ends once the lane is edited some other way.

## Events tray

The status bar along the bottom (or the left edge, per the Tray setting) doubles as the agenda view. Collapsed, it shows what's next from your untyped (Type: None) linked calendars: the next event and how soon it starts, or — while one is under way — `NOW` and its time left, until the next is ten minutes off. Cancelled events are skipped; tap the line to open the event. **Next Event** in Settings → Look & feel picks what it shows: Everything, All Day (all-day events only), Short (timed events only) or None. The tray lists each event by its date (a day, or the run of days it covers). Events with the same title in a week and type — case, accents and punctuation aside, and for short events the part before a separator — share one row marked **⊞**, with how many it holds and their dates; tap it to list them (**⊟**) and again to close it, and tap a listed one to open it. Long-press an event — or press **Shift+Enter** on a keyboard-focused one — to start selecting; selected events collect in the tray as structured rows that can be copied out as a TSV table or downloaded as `.ics`, and events living in local lanes can be moved, copied, or deleted across lanes from there.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| <kbd>/</kbd> (or <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>/</kbd>) | Toggle [search](#search) — focuses the query field; <kbd>Enter</kbd> there jumps to the first upcoming match, or to the date typed |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>F</kbd> | Open search, or select its query if it's already open (over a dialog or Settings, the browser's own find) |
| <kbd>s</kbd> (or <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>,</kbd>) | Open/close settings |
| <kbd>1</kbd>–<kbd>5</kbd> | Zoom to 1M / 3M / 6M / 1Y / 2Y, keeping the current center |
| <kbd>.</kbd> | Switch to the 1W week view |
| <kbd>0</kbd> | Jump to today |
| <kbd>Shift</kbd> <kbd>Space</kbd> | Cycle the shared day marker — today ↔ the marker you've set |
| <kbd>←</kbd> <kbd>→</kbd> | Move the focus ring to the previous/next event in the lane; in 1W, to the adjacent day. With no event focused, move the day marker back/forward a day; with <kbd>Ctrl</kbd>/<kbd>⌘</kbd>, to the start of the previous/next week (1M), month (3M, 6M) or quarter (1Y, 2Y); with <kbd>Shift</kbd>, stretch it into a duration a day at a time. With the event card open, page prev/next — stepping through the days of a multi-day span first |
| <kbd>↑</kbd> <kbd>↓</kbd> | Jump to the adjacent calendar lane, landing on the nearest-in-time event; in 1W, move within the day. With the event card open, go straight to the previous/next event |
| <kbd>Alt</kbd> <kbd>←</kbd> <kbd>→</kbd> | Move the focused [local event](#rescheduling-local-events) a day earlier/later |
| <kbd>Alt</kbd> <kbd>↑</kbd> <kbd>↓</kbd> | In 1W, move the focused local event 15 minutes earlier/later |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Z</kbd> | Undo the last move or resize of a local event |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>J</kbd> (or <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>B</kbd>) | Open/close the events tray (VS Code's panel and sidebar keys) |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>A</kbd> | With the tray open, select its events alone — times and combined rows' members included — to copy, or to ask your browser's assistant about (in Edge, right-click → Ask Copilot, or open Copilot with it selected). A marked period's title comes first |
| <kbd>Space</kbd> | Toggle the 1W week view and back; double-tap to jump to today |
| <kbd>Enter</kbd> | Open the focused event. Dialogs hand focus to their primary action — COPY on the event card, Save in the event editor — so <kbd>Enter</kbd> triggers that |
| <kbd>Shift</kbd> <kbd>Enter</kbd> | Select/deselect the focused event into the [tray](#events-tray) |
| <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>s</kbd> | Save the open edit form (calendar, event, or rule) |
| <kbd>n</kbd> <kbd>p</kbd> | Page the view forward/back (also <kbd>j</kbd> / <kbd>k</kbd>) |
| <kbd>c</kbd> | Draft a new event · <kbd>r</kbd> refresh feeds · <kbd>#</kbd>/<kbd>Del</kbd> delete the focused local event · <kbd>?</kbd> this shortcut list |
| <kbd>Esc</kbd> | Close the topmost layer — dialog, event card, settings, search — then clear the selection, then the focused event |
| <kbd>Esc</kbd> <kbd>Esc</kbd> | With nothing left to close, a quick double press clears the day marker |

Bare-key shortcuts stay out of the way while typing in a text field; <kbd>Ctrl</kbd>/<kbd>⌘</kbd> combos and <kbd>Esc</kbd> work everywhere, except <kbd>Ctrl</kbd>/<kbd>⌘</kbd> <kbd>Z</kbd>, <kbd>A</kbd>, <kbd>J</kbd> and <kbd>B</kbd>, which a text field keeps for itself.

## Settings

- **Look & feel** — [flavor and scheme](#themes--flavors) (each with Auto and Shake!), spacing, tray side, next events in the status bar, font size (also a pinch, trackpad pinch or <kbd>Ctrl</kbd>-scroll over the toolbar, tray or Settings; the status bar shows the new size, 100% at the default with a haptic tick), border weight, motion, and haptics
- **Time & date** — language, date and time formats, the two timezones shown side-by-side in the 1W week view, a DST override, past/future months visible (also bounds how far the 1W week view scrolls), and morning/evening limits (hide timed events outside a chosen hour range, and drive the 1W day/night shading)
- **Rules** — find & replace rules: rename, recolour, or hide events by keyword, by length (shorter or longer than a number of days, weeks or months), or both — e.g. an empty rule for events longer than 14 days with the **Thin** style turns long runs into a slim pill under a small title (a default rule already does this for events longer than six weeks)
- **Calendars** — add, reorder, and configure ICS feeds. Leave a new calendar's name blank and it fills in from the feed a moment after you paste its address; the calendar is loaded meanwhile, so it shows at once when saved. When a feed names itself, the Name label reads **Name\*** and clearing the field goes back to the feed's own name. You can also paste a Google Calendar **share** or **embed** link (e.g. `https://calendar.google.com/calendar/embed?src=…`) and it's converted to that calendar's ICS feed automatically — the calendar must be shared publicly, otherwise Google returns a 404 and the feed shows an error explaining how to enable public sharing. A calendar's **Lanes** setting packs its row as tightly as it can (**Compact**, the default) or splits it into labelled bands. Both read an event's location (as displayed, after rules) as three parts, `Space, Venue (Locale)` — `Main Stage, Music Hall (Athens)`. The locale is only ever the bracketed part at the very end; the rest splits at `—`, a comma followed by a space, or a hyphen, en dash, `/` or `·` with spaces around it (not inside brackets or a web address — `Hall 1,2` and `Upper/Lower Foyer` stay whole), its last part being the venue and anything before it the space (`Room 2 (Upper) (Harbour Hall)` is the venue `Room 2 (Upper)` in the locale `Harbour Hall`). **Group By Venue** gives each venue its own band, labelled `Music Hall (Athens)`, its spaces packed together. **Group By Locale** gives each locale one band, its venues packed together; a location without a locale goes by its venue, so `Delphi` joins `Theatre, Delphi (Delphi)`. A venue written without its locale joins the band of the same venue with one (`Music Hall` with `Music Hall (Athens)`) when the calendar names only one locale for it. The same event at several locations of a locale shows as one pill, and its card lists the other locations after the first. An event with no location that names one in its title after an `@` (`Concert @ Main Stage, Music Hall (Athens)`) shows the title before the `@` and takes the rest as its location. Locations show as written, less what's missing: empty parts drop out, `(Athens)` reads `Athens`, and a locale that repeats its venue is named once — `Delphi`, not `Delphi (Delphi)`. Either way events without a location come first, then the band whose next event comes soonest; bands with only past events show only while you scroll back into the past. The week view (1W) stays merged. A calendar's **Pills** setting decides how its events combine into pills: **Group & Combine**, the default, does both of the below; **Group Repeated** runs the days of an event with the same title into one ×N bar; **Combine Similar** keeps each day its own pill but treats similar titles — short events agreeing up to a separator — as one in the tray; **Show Separate** combines nothing, in the row or the tray. Every option but the last also folds the same event across a locale's locations.
- **Refresh interval** — 30 min / 1 h / 4 h
- **Fetch calendars** — **Auto** (the default), **Direct** or **Proxy** (our proxy server); see [Privacy](#privacy)

## Themes & flavors

Appearance is two independent axes: a **flavor** (the colour palette) and a **scheme** (Auto / Light / Dark — Auto follows the system). To flip between light and dark without opening Settings, hold the gear icon for about half a second and let go (a tick marks the moment, and a sun or moon briefly replaces the icon); holding on to 3s locks [kiosk mode](#kiosk-mode) instead. Both axes also offer **Shake!**, which picks at random: a fresh choice each launch, and another every time you shake the device. Set just one axis to Shake! to keep the other pinned. Shaking needs a device with an accelerometer, so it works on phones and tablets (including installed Chrome/Edge web apps and iOS home-screen web apps, where iOS asks for motion access on your next tap) but not on most desktops — and never in desktop Firefox, which doesn't expose motion data to web pages at all. Where shaking isn't available, Shake! still re-rolls on every launch. Each flavor defines four tokens, in a light and a dark variant: `--paper-color` (the page), `--ink-color` (text and lines), `--accent-color`, and `--link-color`; every other colour in the UI derives from those. Each flavor pairs its accent with a contrasting link colour — often another part of the namesake plant (pepper's red with a pimento green, juniper's green needle with a blue-violet berry), sometimes just a complementary hue (sage's violet flower with a deep blue, cinnamon's brick red with a deep pink). Links rest at the ink colour and reveal `--link-color` on hover/active/focus. In the swatches below the square is the paper and the ⁂ stars are the ink, accent, and link colours. Each swatch links to its SVG source in [`docs/flavors/`](docs/flavors), where the shapes carry the token names as ids.

| Flavor | Light | Dark |
| --- | --- | --- |
| **Pepper** (default) | [<img src="docs/flavors/pepper-light.png" width="96" height="96" alt="Pepper, light">](docs/flavors/pepper-light.svg) | [<img src="docs/flavors/pepper-dark.png" width="96" height="96" alt="Pepper, dark">](docs/flavors/pepper-dark.svg) |
| **Juniper** | [<img src="docs/flavors/juniper-light.png" width="96" height="96" alt="Juniper, light">](docs/flavors/juniper-light.svg) | [<img src="docs/flavors/juniper-dark.png" width="96" height="96" alt="Juniper, dark">](docs/flavors/juniper-dark.svg) |
| **Bergamot** | [<img src="docs/flavors/bergamot-light.png" width="96" height="96" alt="Bergamot, light">](docs/flavors/bergamot-light.svg) | [<img src="docs/flavors/bergamot-dark.png" width="96" height="96" alt="Bergamot, dark">](docs/flavors/bergamot-dark.svg) |
| **Rose** | [<img src="docs/flavors/rose-light.png" width="96" height="96" alt="Rose, light">](docs/flavors/rose-light.svg) | [<img src="docs/flavors/rose-dark.png" width="96" height="96" alt="Rose, dark">](docs/flavors/rose-dark.svg) |
| **Cinnamon** | [<img src="docs/flavors/cinnamon-light.png" width="96" height="96" alt="Cinnamon, light">](docs/flavors/cinnamon-light.svg) | [<img src="docs/flavors/cinnamon-dark.png" width="96" height="96" alt="Cinnamon, dark">](docs/flavors/cinnamon-dark.svg) |
| **Sage** | [<img src="docs/flavors/sage-light.png" width="96" height="96" alt="Sage, light">](docs/flavors/sage-light.svg) | [<img src="docs/flavors/sage-dark.png" width="96" height="96" alt="Sage, dark">](docs/flavors/sage-dark.svg) |

## Import & export

The Configuration section's **Import** button (and long-press to paste from the clipboard) accepts two kinds of input, auto-detected from the content:

- **A JSON config** — the format produced by **Export** — replaces your current calendars, rules, and settings. Use it to move a full setup between devices, alongside [share links](#share-links).
- **An `.ics` calendar file** — adds its events as a new **local lane**, named after the calendar (`X-WR-CALNAME`), the file, or the import date. A local lane behaves like the built-in **Draft**: its events are editable, stored in `localStorage`, and not synced to any URL. Repeating events stay repeating: each is kept as one event with its rule (`RRULE`), skipped days and timezone, so it repeats past the visible window, edits as one and exports as it came. A rule finer than days (hourly, `BYHOUR`, week numbers) is expanded to fixed copies within the visible window instead; a changed single occurrence becomes an event of its own. No link to the source file is kept. Each `.ics` you import becomes its own lane, and any imported lane can be deleted.

In **Calendars**, each row carries a marker that distinguishes local lanes (Draft and imported `.ics`) from URL-backed feeds: an **unlink** glyph for local, not-synced lanes and a **link** glyph for linked URL feeds. Each local lane can be exported back to an `.ics` file from its row. Exports keep each event's `UID` and carry a `SEQUENCE` / `LAST-MODIFIED` that go up with every edit, so re-importing an updated export into another calendar app updates the events instead of duplicating them. A small dot on the download button marks a lane edited since you last exported it (in this session).

## Share links

The **Share** button in Settings → Configuration copies a link (or opens the native share sheet) that carries the whole setup in the URL itself — nothing is uploaded anywhere: the linked calendars with their names, types, travel tags, and timezones; the find-and-replace rules; a snapshot of the current view (zoom, language, date format, scheme, flavor); and the kiosk PIN if one is set. Hidden calendars are left out, linked and local alike; [Export](#import--export) still carries them. The payload is deflate-compressed into the link's `#` fragment (`#s=…`), which browsers never send to a server, so opening a link reveals nothing to ours. Past ~2000 characters the button still shares, with a warning that some apps cut long links short; [Export](#import--export) is the lossless route. The date being viewed rides along (`&d=…`), so a link also works as a plain "look at this date" pointer even without importing. Older `?s=` links still open.

Opening a share link brings up the **Import shared setup** prompt, stating how many calendars and rules it carries, with three choices:

- **Replace yours** — swap your calendars and rules for the shared ones.
- **Merge** — keep everything you have and add only the shared calendars (by URL) and rules you don't already have.
- **Cancel** — dismiss; nothing is imported.

Either import also applies the shared view settings, and a link carrying a kiosk PIN locks the app on arrival (see [Kiosk mode](#kiosk-mode)).

A link cut short on the way (some apps truncate long links) still opens: the prompt lists the calendars, rules and events that arrived whole and says the link was cut, so you can import those or ask for the rest. It never imports by itself.

## Privacy

There is no account and no database: settings, calendars, rules and local events live in the browser's `localStorage`. What the app keeps in its address — zoom, language, date format, scheme, the marked date, a share link's payload — sits after the `#`, which browsers never send to a server.

Calendars are fetched in one of three ways (Settings → **Fetch calendars**):

- **Auto** (default) — the browser asks each calendar's host itself, without cookies or a referrer, wherever the host allows cross-origin reads; our server never sees those calendars. Hosts that don't allow it (Google, Outlook and iCloud among them) go through the proxy, and the app remembers such hosts — for an hour after a first unanswered try, a week once it's clear — rather than asking them again on every refresh. A host's own error, such as a missing calendar, is shown as is rather than retried through the server. A host that serves you directly sees your IP address.
- **Direct** — only the calendars' own hosts; a calendar whose host doesn't allow it (Google, Outlook, iCloud) shows an error instead of going through our server. Public holiday calendars, and any your server provides, still come through it. The hosts see your IP address.
- **Proxy** — every calendar goes through our proxy server, which hides your IP address from the calendars' hosts but sees their addresses.

Calendars on a private network (`localhost`, `192.168.…`, `.local` / `.lan` / `.internal` names) aren't fetched in any mode — the proxy refuses them, and a shared link shouldn't make your browser reach into your network; in Auto, a calendar that redirects goes through the proxy, which checks every step, and in Direct a redirect that ends on a private address is refused. Google's public holiday calendars go through the proxy in every mode: they're the same for everyone, so the proxy's shared cache keeps one copy for all users. The proxy receives any other calendar's address in a request header rather than the URL, so it stays out of access logs, and those answers are marked `no-store`: no copy is kept in a shared cache or by the service worker. The proxy answers only the app itself: other websites can't route their requests through it. Pages send no referrer, the app loads no third-party scripts or fonts, and there are no analytics.

## Kiosk mode

For wall displays and shared screens. Long-press the gear icon (~3s) to set a 4-digit PIN; the icon becomes a padlock and the app locks into a read-only view — settings, calendar/rule editing, the events tray, and all downloads/exports are disabled, while browsing, search, and collapsing/expanding calendar rows still work. Long-press the padlock (~3s) to bring up the unlock modal; the correct PIN clears the lock. The PIN survives reloads (so the screen stays locked), and the **Share** button produces a [share link](#share-links) that, when opened, prompts to import the setup and then lands locked. Five minutes after the last touch, a locked screen returns home: open cards, search and selections close, and the zoom, rows and day marker go back to how they were when it locked, on today (or the marked day, if it was locked with one). A screen nobody touches is left as it is. A locked screen doesn't import share links, nor take their language, scheme, zoom or date: unlock it first. **Signage:** a display with no touch screen, mouse or pen imports any share link by itself, replacing its setup — a kiosk link locks it, and a newer kiosk link replaces the setup and the lock (a link without a lock replaces the setup and keeps the display's lock), since nobody there could tap through a dialog. A link cut short is refused there, with a note on screen. A kiosk link only opens where the app is served over https, and a link cut short never arrives without its lock. Neither the link nor the device stores the PIN itself, only a salted, deliberately slow hash of it, so it can't be read off either. The PIN guards the app's own controls: someone with the link and an hour of computing could find it by trying every PIN, and the link's calendars are readable without it — it's a lock against casual use, not encryption.

## Developer & testing

The **Reset** button in Settings → Configuration normally takes two taps to reset everything to defaults. It also carries a hidden developer shortcut: **long-press it (~3s)** to reset to defaults *and* seed a demo dataset — a **Draft** lane of varied sample events (past/future all-day spans, timed meetings around today, overlaps across categories) plus a second imported test lane — then reload. A confirm dialog guards it, since it replaces your current calendars, rules, and settings. Handy for exercising the timeline, the 1W week grid, and the layout code without wiring up real feeds.

## Credit

Dialectic Acheiropoieton of Heracles Papatheodorou and Claude.

MIT License.
