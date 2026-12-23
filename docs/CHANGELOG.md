# Changelog

All notable changes to CoolDesk (desktop app + Chrome extension) are documented here.

## [3.0.0] — Unreleased

### Changed
- **CoolDesk is now the sidebar, the dock and Spotlight.** Turn on either the sidebar, the dock or both; Spotlight is always a shortcut away.
- **One Settings window**, with your workspaces on its Home page and the options for the sidebar, the dock and Spotlight in one place.

### Added
- **Choose what Spotlight shows** before you type, or keep only the search field.
- **Folders open with motion.** A folder unfolds from its row, and going back returns you to the one you left, still selected. Reduce Motion is respected.
- **Link groups in the sidebar have their own colors.**

### Fixed
- **Code previews no longer run under the line numbers** when you scroll sideways.

### Removed
- **The in-app browser.** It's now a separate app, [Kaze Browser](https://kazekit.com/apps). CoolDesk opens links in your usual browser.

## [2.0.22] — 2026-11-17

### Added
- **More than one CoolDesk window.** New Window (Ctrl/Cmd+Shift+N, the tray, or the button in Browse's side panel) opens another full app window on the screen under your cursor. Each window keeps its own tabs, terminals and current space; your saved data stays shared.
- **Save anything to a space.** Every tab's toolbar has a Save button — web pages, files, folders and terminals — plus Save all in the Tabs header. Saved shells open a terminal in that folder, and saved dev servers remember their start command: press play to run it and open the page once it's up.
- **Rearrange multi view by dragging.** Drag a tile by its grip onto another tile's edge to put it on that side, onto its middle to swap, or onto the view's edge for a full column or row. Your layout is kept until you choose Auto-arrange, and moving a tile never reloads its page or restarts its shell.
- **Clipboard history, reorganised** — category chips on one line, rows shaped by kind (code, links, colors, images), and an Images grid with a full-window viewer you can page through with the arrow keys.
- **A usage meter** in Browse's toolbar shows CoolDesk's own memory and CPU.
- **Terminal tabs that ring while off screen get a dot.**

### Changed
- **On macOS, clicking CoolDesk in the Dock reopens the full app** after you've closed it to the tray, and CoolDesk leads the running apps list in the dock bar and sidebar.
- **Removing pinned items** — links, files, folders, shells and servers each have a remove button, and the same folder no longer shows up twice.

### Fixed
- **Claude Code and other full-screen terminal programs left stacked prompt fragments** after the terminal resized (focus mode, full screen, side panel). The terminal now resizes once it settles.
- **Esc no longer drops you out of focus mode** while you're typing in a terminal or text field.

### Security
- **Tighter webview.** No inline scripts, no file access to credential and browser-profile folders (.ssh, .aws, Keychains, browser profiles and so on), links only open http(s), mailto and system settings, shared team notes are sanitised, and release builds no longer ship the web inspector.

## [2.0.21] — 2026-11-11

Includes everything from 2.0.20, which was out for a few hours and never reached winget.

### Added
- **Single | Multi switch** in Browse's toolbar, with its own focus-mode button.
- **Scratch notes.** A New note button (the Tabs header, the multi view bar and the new-tab screen) opens a note that stays with its tab until you save it to a workspace.
- **A blank tab offers a shell, a note or your files**, right on the new-tab screen. It no longer opens Home in the side panel.

### Fixed
- **Claude Code and other full-screen programs drew garbled in terminal tabs** — lines at the wrong width, overwriting each other. The shell now always gets the terminal's real size once it starts, and symbols and emoji are measured with Unicode 11 widths.
- **The sidebar's shell said "Couldn't start a shell".** Since the sidebar became its own window in 2.0.19, the terminal only accepted the main window and Spotlight. Shells now start in the sidebar and bar windows too.
- **The file manager stays usable in narrow multi view tiles** — its sidebar becomes a drawer and the preview keeps its room.
- **A folder tile went blank in multi view** when you clicked another tile, like a shell next to it. Folder tiles now stay on screen; only the tile you're in takes the keyboard.
- **The sidebar's folder browser was squeezed to a few rows** by an empty preview pane under the list. It's a full-height list again.

## [2.0.19] — 2026-11-11

### Added
- **CoolDesk speaks 14 languages** — English, Spanish, French, German, Italian, Portuguese, Russian, Turkish, Indonesian, Hindi, Arabic (right-to-left), Chinese, Japanese and Korean, across Settings, the sidebar, the dock and the widgets. Pick one in Settings → General, or let it follow your system.
- **Sidebar and dock are separate windows.** The sidebar and the taskbar-style dock each get their own window and edge handle, and you turn them on independently in **Settings → Windows** or from the tray — one, both or neither, alongside the full app. Drag the sidebar's inner edge to resize it.
- **Multi view shows your open tabs side by side** — pages, terminals, files and folders in a grid that fits the window, with dividers you can drag. A layout menu switches between single view, multi view and focus mode.
- **Cool Activity and Settings open as tabs.**
- **Search suggestions** from your chosen engine (Google, Bing, DuckDuckGo, Brave, Ecosia, YouTube) in Spotlight, the address bar and Home's search. Turn them off in Settings → General → Search suggestions.
- **Spotlight commands** — `/shell` for real shells inside Spotlight (they keep running when it closes), `/todo` and `/notes` for to-dos and notes per workspace, and `/help`.
- **Clipboard history in Browse's Home**, next to the Shelf — click a clip to copy it back.

### Changed
- **Browse is simpler.** No header bar: one ☰ menu holds the sidebar, dock, Cool Activity, Settings and updates. The side panel is just **Home** and **Page**, and Home is one page — search, tabs, the workspace's pinned links (pick the workspace right in its header), folders, notes on the page, clipboard and Shelf.
- **Folders open as tabs** with the full file manager, instead of in the side panel.
- **Browse shows only what opens inside it** — running apps and your other browsers' tabs stay in the sidebar, dock and Spotlight.
- **The main window always stays the full app** and opens maximized; it no longer turns into the sidebar or the bar.
- **The Shelf holds files only** — downloads and dropped files. Copied text and images live in clipboard history.
- **macOS-style dropdowns and menus** in Settings and Browse; a cleaner, solid address-bar suggestion list with short paths.
- **Terminal tabs** use a short prompt and show the folder you're in.
- **Widgets follow the app language**, including dates and numbers.

### Fixed
- **Pages felt slower than in a browser** — they now appear as soon as they can draw, instead of after every image and ad has loaded.
- **A page could stay stuck on screen** after closing its tab while it was still opening.
- **A white block** could cover Settings, and a **terminal could start all white**.

## [2.0.18] — 2026-11-06

### Added
- **49 new-tab layouts, in five groups** (extension):
  - **Vibes** — Search, Zen, Deep work, Fun, Morning, Dev.
  - **Start pages**, after popular new tabs — Greeting (big clock, greeting, today's focus, quote), Shortcuts, Start Page, Minimal, Launchpad, Columns.
  - **Just for fun** — Poster, Orbit (shortcuts circling the clock), Desktop (magnifying dock), Terminal, Newspaper, Scrapbook, Night, Corners, Sidebar, Bento, Cockpit.
  - **Designs** — Word Clock, Analog, Flip Clock, Binary, Tree, Code Rain, Synthwave, Retro OS, Neon, Swiss, Bauhaus, Brutalist, Blueprint, Chalkboard, Receipt, Boarding Pass, Aurora, Day Cycle, Ink, Progress.
  Card-board layouts keep their own boards (Customize cards still works), so picking one never overwrites your Custom layout.
- **Search bar with suggestions.** Web suggestions from the chosen engine (Google, DuckDuckGo, Bing) plus your open tabs, bookmarks and history as you type; Enter only ever runs the row you picked, Cmd/Ctrl+Enter opens a new tab, typing a site goes straight to it. Open tabs switch instead of duplicating.
- **One Customize panel** (bottom-right) for the whole new tab: **Layout** (all 49 with search and shuffle, plus what to show), **Look** (40 wallpapers or your own image URL, gradient themes, brightness, rotation, font, text size) and **Settings** (auto-group tabs, session tracking, desktop sync, auto-update, export/import, replay the tour). Everything applies instantly.

### Changed
- **The corner buttons and the Settings window are gone from the new tab** — everything lives in the Customize panel. The desktop app keeps its Settings window.
- **Widgets refreshed** — cleaner labels, buttons and inputs across all 39; Water fills real glasses, Breathe glows, Quick Links show site icons, Web Search is one pill.
- **Local AI** settings appear only in the desktop app (they configure the app's sidecar; the extension had nothing behind them).

### Fixed
- **Currency widget was always "Offline".** Its rate service moved to `api.frankfurter.dev`; the old address redirected there, which the extension blocked.
- **Year in Dots, Color Palette, Decision Maker, Moon Phase and Timer** no longer overflow or clip their cards.
- **Text inside the new-tab pieces went white-on-white** on light designs with a wallpaper on (wallpaper mode forced every span and input white).
- **Theme changes made in Settings now apply to the whole page right away**, not only after a reload.

## [2.0.17] — 2026-11-03

### Added
- **Usage analytics that can tell "used" from "running"** (all opt-out via Settings → Anonymous Usage Stats; no queries, URLs, file names or content — see `worker/README.md` for every field):
  - **The heartbeat actually repeats.** It used to run once per launch — the "every 6h" recheck had no timer — so an app left running and woken from sleep looked like a one-day user. The main window now pings at launch, every 6h, and on the first input of each new UTC day (`startHeartbeat` in `updateService.js`).
  - **First-run ping from Rust**, sent in `setup` before any window loads, so an install whose UI never comes up is still counted (`ui_seen = 0`).
  - **`active_minutes`**: minutes with any input in a CoolDesk window. Real DAU is `active_minutes > 0`.
  - **Feature counters** for a fixed list (spotlight results by kind, workspaces opened/created, agent requests, clipboard re-copy, vault unlock, dock, onboarding), stored per day in D1 `feature_counts`.
  - **No more lost counts.** Counters are cleared only after the endpoint answered; a failed ping keeps them for the next one and is itself counted (`ping_failures`). Previously the spotlight count was cleared even when the ping had silently fallen back to GitHub.
  - **`channel`** (`release` / `test` / `local` / `dev`) so CI and dev builds stay out of the numbers.
  - **Real install source on Windows**: the NSIS installer records `winget` (manifest passes `/SOURCE=winget`) or `direct`; MSI installs report `msi`, pre-existing ones `legacy`. It used to say `winget` for every Windows install.
  - **One-time "How's CoolDesk working for you?"** strip after 7 active days, three fixed answers.
  - **Uninstall reason**: a real uninstall on Windows (not an update or reinstall) opens cool-desk.com/uninstall, which now offers an optional one-tap reason — for the extension too.
- **winget downloads counted separately**: releases publish a byte-identical `-setup-winget.exe` that only the winget manifest points at.

### Fixed
- **Windows in-app updates were rejected by their own signature check.** The release workflow Authenticode-signs the `.exe`/`.msi` *after* tauri-action wrote the updater `.sig`, so the published installer no longer matched it (v2.0.16's `setup.exe` fails verification; the macOS `.app.tar.gz`, never re-signed, passes). The updater signature is now recomputed over the final bytes and re-uploaded with them, in release and test builds alike.

### Changed
- **Windows: one installer.** winget and the R2 mirror now offer only the NSIS `setup.exe`. Offering the MSI as well let one machine end up with both a per-user and a per-machine install, and split download counts across two files. The MSI is still built and listed in `latest.json` (`windows-x86_64-msi`), so existing MSI installs keep updating in-app.
- **Windows: the installer sets up WebView2 when it is missing** (`webviewInstallMode: embedBootstrapper`, previously `skip`). Without it, CoolDesk could not start on a PC lacking the runtime (older Windows 10, LTSC, some managed machines), and failed without saying why.

## [2.0.16] — 2026-10-18

### Added
- **New tab layouts.** A layout button next to settings switches the extension's new tab between Classic, Mirror, Split, Stacked and Focus, and shows or hides the widgets, activity summary, feed, Favorites and individual feed tabs — or everything (Zen, wallpaper only). Hiding one side keeps the other where it was.
- **Custom layout — build your own.** Every piece of the page becomes a card on a macOS-widget grid (small square cells; small 2×2, medium 4×2, large 4×4): each widget on its own, Favorites, the activity summary, the feed, or the feed pinned to one section (Browsing, Local, Suites, Search, Media). Customize mode: drag a card anywhere (it stays where you drop it; cards it lands on move down), resize it from 1×1 to 6×6, add from a searchable list, remove with ⊖, Esc or Done to finish. A section with its own card leaves the main feed's tabs.
- **25 Featured wallpapers** at the top of the picker and in rotation — abstract art and landscapes, each checked for a high-resolution landscape original and served as a 4K crop in AVIF/WebP. Wallpapers get a soft vignette and a touch more colour.
- **Glanceable widgets scale to their card** (clock, weather, timers, countdowns…), up in big cards and down to fit small ones; list widgets get more rows instead.
- Security policy and issue templates for the repo.

### Changed
- **Windows: the docked sidebar and bar are now see-through, like macOS.** Cards (sidebar) and the pill (bar) float over the real desktop instead of a panel. The window is built `.transparent(true)` on Windows; macOS keeps its opaque window and flips `setOpaque(false)` only while docked, which is the one thing Win32/WebView2 cannot do since it fixes transparency at window creation. This was long assumed impossible off macOS — the objection on record was that `backdrop-filter` glitches inside a transparent window, which is WebKit’s problem and not Chromium/WebView2’s. The bar window now also hugs its pill (`BAR_CONTENT_WIDTH` and `dock_set_bar_content_width` are no longer macOS-only): a transparent full-width strip is invisible but still swallows clicks meant for windows behind it.
- **Windows/Linux: the dock and sidebar no longer show the wallpaper.** Wallpaper mode makes `body` transparent so the desktop shows through the window — right at full size, wrong in a narrow strip where what shows through is mostly other windows and cards become hard to read against them. macOS already handled this with its see-through dock (`dock-see-through.css`), which needs the native `set_see_through` it alone has; everywhere else the docked panel now goes solid instead. Dropping the `wallpaper-enabled` class lets each theme's own `.bg-*` gradient reassert itself, so no colour is hardcoded and light themes stay light. The saved preference is untouched — undocking brings the wallpaper straight back.
- **See-through widgets** in the extension: widgets drop their own dark card and sit on the board's glass; primary buttons (Start, Save…) are glass instead of solid white.
- **No scrollbars on the new tab panels** — content fades out at the edge that has more to scroll to. Other scrollbars are 6px again (a global Firefox rule had switched Chrome to its wider native bar).
- Cards have no outline (the glass and its shadow define the edge); the feed's tabs are an underline tab bar; feed row labels and "2 tabs" counts are soft pills; the Favorites strip scrolls inside small cards instead of clipping.

### Fixed
- **Windows: dozens of terminal windows opened on launch (regression in 2.0.15).** The folder tiles' git badge ran `git status` as a child process per folder, without `CREATE_NO_WINDOW`. A GUI app spawning a console program makes Windows allocate a console for it, and with "Default terminal application" set to Windows Terminal each allocation became a real terminal window — about 30 at startup and another ~20 every two minutes, since the badge is computed for the folders of *every* workspace and refreshed on a timer. The same flag was missing on the `.cooldesk` project-link and local-resource git calls. All git invocations now go through `proc::command`, which sets the flag on Windows and is a plain `Command` elsewhere. Unaffected on macOS and Linux, which have no console to allocate.
- **Windows: "Update" in the app never worked, in any release.** It ran `winget upgrade --id cool-products.CoolDesk`, but the published package is `CoolDesk.CoolDesk` — the id had been derived from the bundle publisher (`CN=cool-products`) instead of the identifier the release workflow submits. winget answered "No installed package found matching input criteria" in the console window that briefly appeared, and because `run_winget_upgrade` returned success as soon as the process *spawned* (never waiting for it or checking its exit code), the app reported the update as applied and the native-updater fallback was unreachable. Present since 2026-06-15, in every tag from 1.0.7 to 2.0.15.
- **The bundled updater now installs on Windows too**, instead of being stubbed out in favour of winget. It works regardless of how the app was installed, and `latest.json` already ships signed `windows-x86_64`, `-nsis` and `-msi` entries. winget stays as a fallback, now with the right id and a pre-flight check so it reports failure rather than claiming success.
- Custom layout: the page could sit 1px taller than the window and snap the feed's scroll back to the top; the board now fits the screen without a page scrollbar.
- A square-cornered blur showing behind cards after a layout switch.
- A second rounded outline inside the feed card.

## [2.0.15] — 2026-10-06

### Added
- **The `/agent` can now look at your tabs, history and apps on its own.** CoolDesk's local server exposes a read-only MCP endpoint (`POST 127.0.0.1:4545/mcp`, `sidecar/mcp.rs`) with seven lookups: `open_tabs`, `visited_sites`, `unfiled_pages`, `site_usage`, `app_usage`, `list_apps` and `suggest_workspace`. Claude Code and opencode are both wired to it, so asking "suggest workspaces from my history" gets an answer built from real usage (time per site, open tabs grouped by window, pages not yet in any workspace) instead of "I can't see your browser". It still can't change anything itself — changes only happen through a proposal you apply.
- **CoolDesk learns from what you keep.** Every agent proposal you apply, untick or discard trains CoolDesk's own url→workspace model (accept/reject counts per site and keyword, saved to `sync-data/workspace-patterns.json` so it survives restarts — it used to be in-memory only). Applied placements stay on a 7-day probation: removing or moving one counts against it, opening it from spotlight search confirms it. The agent sees the learned guesses, and the placements you've turned down, so it stops re-proposing them.
- **Proposals as a diff of your workspaces.** The proposal card groups changes by workspace with `+`/`−` counts, a *new* badge, each change's one-line reason, and what the workspace already holds folded under "N already here". A url moved between workspaces shows as one move. Untick single lines or a whole workspace.
- **Review one by one.** Step through a proposal a change at a time — `Y` keep, `N` skip, `←`/`→` move, `Esc` back to the list.
- **File manager updates live.** The open folder is watched (FSEvents / ReadDirectoryChanges via `notify`), so a finished download or a file saved from another app appears without a refresh. A download's temp-file-then-rename settles into a single update.
- **`/u`, `/a`, `/f` become a pill** (URLs / Apps / Files) like `/agent` does, instead of staying in the search text. Backspace on an empty box removes it.
- **"Ask the agent" from a workspace** now runs like `/agent`, aimed at that workspace: the pill shows the workspace, your message shows only what you typed, and follow-ups stay focused on it.

### Changed
- **Agent chat redesigned:** your message as a right-aligned bubble, the answer in a soft bubble on the left with Copy / Ask again under it, one live activity line while it works ("Reading which sites you use… · 3 steps") instead of a growing list, and a one-line summary of what it looked at afterwards.
- **Shorter answers:** with a proposal the agent writes one or two sentences and puts the reasoning on each change, instead of repeating the card in prose. Asking for suggestions now always produces a card you can apply.
- **Applying a proposal takes ⌘/Ctrl+Enter.** A plain Enter always sends your message.
- **opencode** runs with `--format json`, so its `> build · <model>` header no longer shows up in the answer.

### Fixed
- **Typing a follow-up and pressing Enter applied the whole pending proposal** instead of sending the message.
- **The agent claimed it couldn't see your history when the sidecar was restarting** — it now says when CoolDesk's data tools didn't connect, and isn't promised tools it doesn't have.
- **The "Create" button in `/agent` kept offering to scaffold the same project** (whichever workspace the dropdown last remembered); it now only appears when `/new-workspace` hands a project off. `/name` and that button no longer fall back to the first workspace in the list when none is picked.
- **The first question asked from a workspace didn't get that workspace's `.cooldesk` project notes.**
- With a URLs scope and nothing typed, a workspace whose name starts with "u" showed up as a result.

## [2.0.14] — 2026-09-24

### Added
- **Linux desktop build**: `.deb`, `.AppImage` and `.rpm` bundles in release CI, an X11/EWMH app scanner and running-apps support, and fullscreen detection for the dock drawer handle.
- **Native updater fallback for macOS/Linux** update installs.

### Fixed
- **macOS: the sidebar/handle only rendered correctly on one screen in multi-monitor setups.** tao's cursor/monitor lookup mixes point and scaled-pixel coordinates, so with a Retina primary display the drawer picked the wrong screen (or fell back to primary) and was positioned with the wrong scale factor. The drawer and handle are now placed in AppKit points on the `NSScreen` under the cursor, clear of each display's menu bar and Dock.
- **winget submissions were failing since 2.0.9** (`CreateRef` permission error): the release workflow now syncs the `winget-pkgs` fork with upstream before komac creates the submission branch.
- Navbar fixes for the Local and Media feed tabs.

## [2.0.13] — 2026-09-06

### Added
- **"Media" tab in the activity feed** (`ActivityFeed.jsx`): shows tabs currently playing audio (polled via `chrome.tabs.query({ audible: true })`) plus a "Recently played" history capped at 20 entries and persisted to `localStorage`, so pausing or closing a tab doesn't lose the last video/song. A real pause action (injects a script that pauses every `<video>`/`<audio>` element on the page) sits alongside the existing mute, with a short suppression window to work around Chrome keeping a tab's `audible` flag true for a couple seconds after playback actually stops.
- **Recently-played media is now deduped by hostname instead of exact URL** — Netflix and similar single-page sites rewrite the tab URL/title on every in-app navigation while audio keeps playing, which previously produced a fresh "Netflix" row on every browse instead of updating the existing one.
- **"Suites" tab in the activity feed**: automatically groups multi-service accounts (Google, Microsoft, Apple, etc. — anything with 3+ distinct services seen) instead of listing each service separately. The active feed tab (All Activity/Local/Suites/Search/Media/...) now also persists across refreshes (`cooldesk-feed-active-tab`), and Local/Suites pull from a 90-day history + live-tabs snapshot instead of the main feed's 4-hour/100-item window.
- **Search and history in the Search tab**: the curated app/search launcher now shows up to 3 recent history visits per app (90 days) when that app isn't currently open in any tab, so a closed ChatGPT thread or similar stays one click away instead of disappearing once the tab closes.
- **"Search my browser" from the spotlight** (`GlobalSpotlight.jsx`): a query can now route through `chrome.search.query`, which opens it in the user's actual default search engine, falling back to a plain Google search tab on the desktop app (no `chrome.search` there) or if the call fails.
- **Edit a workspace directly from its card**: workspace cards can trigger `/edit-workspace` (new `editTarget`/`onExitEditMode` props on `GlobalSpotlight`) instead of requiring the user to type the workspace's name into the spotlight first.
- **The agent can now see the user's actual tabs, history, bookmarks, and apps.** It previously had no tool for this (only WebSearch/WebFetch) and would fabricate plausible-looking URLs when asked to "search my history" instead of saying it couldn't. `runAgentWithBrowsingSnapshot` gathers a real snapshot the same way a bare `/u`/`/a` browse already does and hands it over as an attachment, so the agent picks from real rows instead of inventing them.

### Fixed
- **Deleting a workspace could silently fail and leave it in place.** `deleteWorkspace` is wrapped in an error handler that never throws — it resolves to `{success, data}` or `{success: false, error}` — but `WorkspaceList.jsx`'s delete handler only did a bare `await`/`try`/`catch`, so any failure was treated as success and the page reloaded anyway with the workspace still there. It now checks `result.success` before treating the delete as done.
- **The workspace-delete confirmation used `window.confirm`**, a native dialog that this Tauri app's windowing setup can leave stuck — never dismissing, or appearing behind the app with no way to click through. Replaced with a custom in-app confirmation modal.
- **A corrupted `sync-data.json` was silently overwritten with an empty default on the very next save**, permanently destroying whatever was still recoverable in it. `sidecar::storage::load_data` now renames an unparseable file aside to `sync-data.corrupt-<timestamp>.json` before falling back to defaults, and both `sync-data.json` and the per-day site-usage files (`sites.rs::save_day`) now write to a temp file and atomically rename it into place instead of writing in place — a crash mid-write can no longer leave a truncated file behind.
- **The sidecar server could panic on chat/graph requests containing accented letters, CJK text, or emoji.** Four log-truncation call sites (`normalize_url_for_graph`, `v3_simple_chat`, `v3_chat`, `v3_suggest`) sliced strings at a raw byte offset, which panics if a multi-byte UTF-8 character straddles that boundary — killing the request's connection. All four now walk back to the nearest valid char boundary first.
- **`POST /sync`'s tab handling wrote straight to the aggregated tab list**, bypassing the per-device map every other tab-write path uses — it could wipe out other connected devices' tabs, and the very next background sync would silently undo `/sync`'s own write on top of that. It now goes through the same `device_tabs_map`/`recompute_aggregated_tabs` path, keyed by each tab's own device id.
- **Remote workspace/note/pin updates that only touched existing items (no new ones in the batch) were merged correctly in memory but never written to IndexedDB** (`syncOrchestrator.js`) — the UI looked right for the rest of the session, then reverted to the stale pre-update data on the next restart.
- **The delta-sync watermark used for "what local changes still need pushing" was also being advanced by unrelated incoming remote updates**, and advanced before a push was even confirmed sent — either way, a still-unpushed local edit could be silently and permanently excluded from sync. Inbound and outbound cursors are now tracked separately, and the outbound one only advances once a push is confirmed to have gone out (the Tauri desktop IPC shim was also found unconditionally reporting success regardless of the actual HTTP status, and fixed alongside this).
- Incoming remote sync updates arriving while a full sync was already in progress raced it — whichever write finished last could silently undo the other's changes. They're now deferred and replayed after the full sync completes.
- **The `dailyCleanup` alarm listener was registered after an `await` in the extension's background script**, so if that alarm itself woke a suspended service worker, the wake event fired before the listener existed and was dropped — the daily activity cleanup could silently stop running.
- **Tab-activity time tracking could attribute a page's viewing time to the wrong tab.** Tab-activation handling resolved the URL from whichever window currently had OS focus rather than the tab that was actually activated, and switching focus between two open windows without changing either one's active tab left tracking pointed at the previous window's stale tab.
- **`EXECUTE_COMMAND` voice/spotlight commands always failed silently** — the extension referenced a `commandExecutor` whose import had been commented out. Restored after confirming it's safe to re-enable.
- The preview pane's drag-to-resize handle could get stuck resizing if the mouse was released outside the app window (no pointer capture); the Places overlay in the file manager didn't close after picking an item on narrow windows; a `501–599px` layout breakpoint had been accidentally deleted, giving that width band the wrong padding. All three fixed.
- The docked sidebar panel's macOS positioning was queued to run after `show()`/`set_focus()` with no ordering guarantee between them, which could let the panel flash at a stale position for a frame; the leave-intent auto-collapse watcher was applying the floating vertical panel's edge margin to the horizontal dock bar too, which has no such gap. Both fixed.
- `run_project_command`'s saved shell commands broke for any project path containing a space (common on macOS: `~/Library/...`, `~/Google Drive/...`) — the working directory was interpolated into the `cd` unquoted.
- The three file-preview Tauri commands (`preview_text_file`/`preview_image_file`/`preview_pdf_file`) read and base64-encoded large files directly on the async command's worker thread, which could stall other IPC calls for the duration; they now run via `spawn_blocking`.
- Roughly 20 IndexedDB write paths across `db/unified-api.js` resolved as soon as the individual request succeeded rather than waiting for the transaction to actually commit, so a transaction abort (e.g. quota exceeded) could report success while persisting nothing. Also fixed: a couple of internal callers that didn't unwrap another function's `{success, data}` result, which could report `success: true` for a write that had actually failed.
- A handful of smaller data-integrity and lock-safety fixes across the same areas: duplicate/colliding-id handling in array merges, two `chrome.storage.local` keys that could race on concurrent writes, an activity-stats flush that dropped stats permanently if the desktop app was offline instead of retrying, and a bounce-detection heuristic that could misattribute session stats to the wrong URL when a background-audio tab was open.

## [2.0.11] — 2026-08-25

### Added
- **The collapsed dock/sidebar edge handle now expands on hover-intent, not just a click.** `handle-main.js` starts a 200ms timer on `mouseenter` before calling `dock_expand`, cancelled on `mouseleave` — long enough that just passing the cursor over the edge (reaching for a traffic-light button, Mission Control, a scroll edge) doesn't pop the panel open, short enough not to feel laggy. Click still expands instantly as before; collapsing back down is unchanged (the panel's existing blur handler).
- **macOS dock/sidebar can now render over another app's fullscreen Space**, not just follow ordinary Space switches. `dock::join_fullscreen_space` (`src-tauri/src/dock/mac.rs`) reuses the same private CGS Spaces API call that powers the Spotlight overlay, but deliberately skips the elevated `NSStatusWindowLevel`/`Stationary`/`IgnoresCycle` treatment (see 2.0.9's fix) so the drawer/handle stay normal, Cmd+Tab-able windows. Since a CGS Space join is a one-time snapshot rather than a standing subscription, a new macOS-only watcher thread in `lib.rs` (gated on `MAC_DOCK_ACTIVE`) rejoins the active Space every 600ms while the dock is visible.

## [2.0.10] — 2026-08-22

### Fixed
- **Clicking a running-but-backgrounded macOS app (Music, Notes, ...) from CoolDesk's dock, workspace cards, Tab Management, or the activity feed did nothing — even though the same app opened fine from the real Dock.** `focus_window_by_pid` (`src-tauri/src/focus/mac.rs`) tried AppleScript (`tell application "X" to activate`, then `System Events` frontmost-by-pid) to bring the app forward. Both can report success without ever presenting a window for an app that's running headless — e.g. Music launched at login as a background media/Continuity helper with zero open windows. The real Dock instead goes through LaunchServices' `open -a <name>`, which reliably triggers the app's reopen-and-show-main-window behavior; `focus_window_by_pid` now tries that first, falling back to AppleScript only if `open -a` can't resolve the app.
- **A failed `focusApp` call was silently swallowed on most screens**, so a click just did nothing with no fallback. `workspaceActivityService.activate()` (used by the dock bar and workspace cards), `TabManagement.jsx`'s `handleAppClick`, and `ActivityFeed.jsx`'s running-app click handler now all fall back to `launchApp` when `focusApp` fails — matching the fallback `GlobalSpotlight.jsx` already had.
- **`launch_app`'s macOS branch fired `open` with `.spawn()` and never checked whether it actually succeeded** — a bad path or a LaunchServices failure was silently discarded. It now uses `.output()` and returns the real error (surfacing to the UI's fallback/error paths) instead of pretending the launch worked.
- macOS window scanning (`scanner/mac.rs`) now only applies the `LSUIElement`/`LSBackgroundOnly` Info.plist filter to processes with no on-screen window, instead of dropping any process matching those flags outright — a menu-bar app that ships `LSUIElement=YES` but flips to a regular activation policy at runtime (putting a real window on screen) was being excluded from the running-apps list entirely.

## [2.0.9] — 2026-08-14

### Fixed
- **Sidebar/bottom-bar dock could get permanently stuck, unreachable from the in-app "back to full window" control.** The fullscreen-Spotlight-overlay work in 2.0.8 raised the main window to `NSStatusWindowLevel` and marked it `Stationary`/`IgnoresCycle` whenever the sidebar or taskbar dock was expanded — behavior meant only for the transient Spotlight overlay, not a window the user needs to keep interacting with. Split into `allow_over_fullscreen_spaces` (sidebar/handle — unchanged, safe scope) and `promote_spotlight_over_fullscreen_spaces` (Spotlight only) in `src-tauri/src/dock/mac.rs`.
- **The docked taskbar bar (and its collapsed edge handle) could render underneath the real macOS Dock or menu bar** — invisible and unclickable, with no way back once collapsed. `drawer_geom` positions horizontal docks against the full monitor rect; `dock::clamp_to_visible_frame` (macOS-only, via `NSScreen.visibleFrame`) now nudges the bar/handle back above whatever the Dock or menu bar actually reserves.
- **macOS installs showing "CoolDesk is damaged and can't be opened."** The DMG is still unsigned/unnotarized, so this can't be fully eliminated yet, but the bundled fix is no longer easy to miss: renamed to "① RUN THIS FIRST — Fix & Open CoolDesk.command", a README explaining why the dialog appears, and the DMG's Finder window is now arranged (`scripts/repack-mac-dmg.sh`) instead of an unstyled file listing.
- **The Homebrew cask silently stopped tracking new releases** — stuck on 1.3.0 while the `homebrew` release job kept reporting success. The update script now fails loudly (with diagnostics) instead of no-oping, and verifies the push actually landed on `origin/master` before declaring victory.
- AI CLI agents (Claude Code, opencode, Codex) spawned from the spotlight could fail to find a binary that works fine in Terminal, on macOS/Linux. The app only inherits launchd's bare `PATH`; `ai_cli.rs` now asks the user's login shell for its real `PATH` (nvm, Homebrew, `~/.local/bin`, etc.) once at startup and merges it in.

### Added
- **Dock-to-side button in the bottom/top taskbar bar** (`WorkspaceDockBar.jsx`): jumps straight to a vertical side dock without backing out to full window first.
- **Explicit per-layout recovery options in the tray/menu-bar icon**: "Full Window", "Side Dock", and "Bottom Bar" now each have their own always-reachable menu item (replacing a single ambiguous "Toggle Workspace Dock") that forces the window visible regardless of whatever state it's currently stuck in.
- **Per-column accent color on the Overview dashboard** (`OverviewDashboard.jsx`): a hover-revealed "card color" chip on both the widget-board and activity-feed columns, same swatch picker as widget tiles.

### Changed
- Onboarding tour's wallpaper step now works in extension mode too (`ExtensionApp.jsx` passes through the wallpaper enabled/url props it was missing).

## [2.0.8] — 2026-08-04

### Added
- **Terminal AI agents inside the spotlight** (`src-tauri/src/ai_cli.rs`, `src/features/spotlight/useAiCli.js`, `aiAdapters.js`, `AgentMarkdown.jsx`, `CopyButton.jsx`): a new agent mode runs Claude Code, opencode, or Codex CLI headlessly and streams the reply straight into the search panel, with a switcher to pick the adapter, a "New chat" control to drop context, and a history of past prompts. The Rust side only knows how to spawn a binary and stream stdout/stderr as Tauri events — which CLI, its args, and whether the prompt goes on argv or stdin is config in `aiAdapters.js`, so adding a new terminal agent is a config entry, not a Rust change. `resolve_bin` walks PATHEXT across every PATH directory on Windows so npm's `.cmd` shim is found instead of the extensionless sh script that Win32 can't start (os error 193).
- **Add-to-workspace via search**: workspace cards no longer own a modal or a search box of their own — clicking their add affordance puts the shared spotlight into "add mode" (`addTarget`/`onAddItem`/`onExitAddMode` props on `GlobalSpotlight`), so the same index used to find a tab to jump to is used to file that tab into a workspace. Picking a result adds it and keeps the panel open for filing several items in a row; Escape exits add mode before it closes the spotlight.
- **Remove items from a workspace card** (`WorkspaceCard.jsx`): every url/app chip now has a × to remove it via a filtered save, in both the compact icon and expanded list layouts. Items that came from a project's committed `.cooldesk` manifest (carrying `_cd`) have no ×, since removing them here wouldn't touch the manifest they actually live in.

### Changed
- **Agent adapter switcher redesigned** (`GlobalSpotlight.jsx`): the row of adapter chips became a single dropdown so it fits alongside the new "New chat" and history controls without crowding the header.

### Removed
- **`AIWorkspaceManager` and its whole tree** (`src/features/ai-workspace/`, ~2,700 lines: `AIWorkspaceManager.jsx`, `AIPromptBar.jsx`, `AISuggestionPanel.jsx`, `WorkspaceEditor.jsx`, `WorkspaceSwitcher.jsx`, `useAISuggestions.js`, `useBrowserData.js`, `useMemory.js`, `useWorkspaceAgent.js`) — its own internal sidebar was the source of a stuck/unresponsive panel; deleting the component in favour of spotlight add-mode above removes the bug along with the code.
- Duplicate curated-wallpaper URL lists in `App.jsx`, `ExtensionApp.jsx`, `ThemesTab.jsx`, and `OnboardingTour.jsx` consolidated into `src/shared/data/wallpapers.js`.

### Fixed
- Stray test scripts and docs moved into `scripts/` and `docs/` (`test_*.js` → `scripts/`, `CHANGELOG.md`/`DEPLOY.md`/`SECURITY_REVIEW.md` → `docs/`) instead of living at the repo root.

## [2.0.7] — 2026-08-01

Desktop app and Chrome extension now share one version number.

### Changed
- **The desktop app jumped from 1.7.1 to 2.0.7 to match the Chrome extension.** Two version lines for one product meant every release note, support thread and bug report had to say which number it meant. From here there is a single CoolDesk version: the app and the extension ship the same number, and the Settings → Version row means the same thing on either surface. Nothing about the app changed in this release — the jump is bookkeeping, and 2.0.7 is a normal semver upgrade from 1.7.1, so the updater treats it like any other.
- Desktop releases are tagged `vX.Y.Z` and extension releases `ext-vX.Y.Z` off the same number. The release workflow reads the version from the tag, so the tag and the `version` fields in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` have to be bumped together.

## [1.7.1] — 2026-07-26

Desktop app 1.7.1 · Chrome extension 2.0.7

### Fixed
- **Jumping to a tab focused the wrong browser, or an unrelated app.** Clicking a tab that lives in another browser made every open browser fight for the foreground. Three causes, all fixed:
  - `syncWebSocket.handleJumpToTab` acted on any incoming tab id with no device, url, or browser guard. Tab ids are small per-browser integers that collide constantly, so each browser activated an unrelated tab of its own and demanded OS focus. Jumps now route by `deviceId` (unique per browser instance), confirm the url before trusting a tab id, and dedupe against the bridge's WS and HTTP-poll receivers via a shared guard (`src/services/jumpGuard.js`).
  - Every Chromium browser reported itself as `"chrome"`, so a jump in Brave asked the desktop app to focus a `chrome.exe` window at Brave's coordinates — and maximised windows share coordinates, so Chrome got the focus. Browser identity now comes from one detector (`detectBrowser` in `src/services/syncConfig.js`) and travels with pushed tabs and focus requests.
  - Native focus matched process names by substring, so `"edge"` also matched `msedgewebview2.exe` and a missed browser focus foregrounded whatever WebView2-hosted app enumerated first. `focus.rs` now maps a browser id to exact executable stems, and the substring fallback skips WebView2 hosts.
- The `native-focus-done` acknowledgement is broadcast to every connected browser; only the browser that requested the focus now re-activates a tab with that id.

### Removed
- Dead `syncOrchestrator.handleRemoteJumpToTab()` — unwired, and it reimplemented the unguarded jump above.

## [1.7.0] — 2026-07-25

### Added
- **Widget board and widget store** (`WidgetBoard.jsx`, `src/data/widgetCatalog.js`, `src/data/customWidgets.js`): a tiled widget surface on the workspace canvas, backed by **39 bundled widgets** in `public/widgets/` — clock, calendar, pomodoro, habits, notes, crypto, currency, converter, GitHub, moon phase, on-this-day, password generator, colour palette, JSON tools, countdown, breathing timer, and more. Widgets render inside a sandboxed host page (`widget-sandbox.html`, `src/services/widgetHostBridge.js`) and receive their tile colour from the host.
- **Workspace dock bar** (`src-tauri/src/dock.rs`, `WorkspaceDockBar.jsx`, `src/styles/dockbar.css`, `src/hooks/useDockState.js`): a persistent docked sidebar registered as a native Windows AppBar via `SHAppBarMessage`, so it reserves screen space instead of floating over other windows. Includes a drag handle surface (`handle.html`, `src/handle-main.js`).
- **File Manager** (`FileManager.jsx`, `src/styles/fileManager.css`): a built-in file browser that links folders on disk to CoolDesk projects.
- **`.cooldesk` project folder and Claude Code plugin** (`cooldesk-plugin/`, `src-tauri/src/sidecar/cooldesk.rs`, `src/services/cooldeskService.js`): a committed, shareable per-project knowledge folder (README, architecture, decisions, todos, resource manifest). Authored by a Claude Code plugin providing `/cd-init`, `/cd-sync`, `/cd-todo`, `/cd-decision`, and `/cd-link` plus session hooks, and read back by the app over `GET /cooldesk`.
- **Onboarding tour** (`OnboardingTour.jsx`, `OnboardingTour.css`): a first-run walkthrough of the app's faces and shortcuts, shown at startup.
- **Backup and restore** (`src/services/backupService.js`, `src/services/backupRestore.js`): export and re-import workspaces and settings.
- **Voice and slash commands** (`src/hooks/useVoiceCommands.js`, `src/hooks/useSlashCommands.js`) wired into the spotlight input.
- **Workspace activity tracking** (`src/services/workspaceActivityService.js`) — per-workspace visit counts and last-activity ordering.
- Accent colour picker and font controls in Settings (`AccentColorPicker.jsx`, `FontFamilyDropdown.jsx`, `FontSizeDropdown.jsx`), plus an expanded wallpaper collection.
- Knowledge-graph node salience scoring (`src/utils/graphSalience.js`).
- Chrome Web Store listing copy (`docs/chrome-store-listing.md`) and this changelog.

### Changed
- **Unified search**: `GlobalSpotlight` is now the single search implementation, used both as the global overlay and embedded inside the desktop app. The separate in-app search UI was removed (see below), so both surfaces share one ranking path and one set of keyboard bindings.
- **Settings and theming redesigned** (`ThemesTab.jsx`, `SettingsModal.jsx`).
- **Workspace cards redesigned** (`WorkspaceCard.jsx`, `WorkspaceList.jsx`) with clearer click-to-navigate behaviour.
- Extension new tab page moved to its own lightweight entry point, separate from the desktop app bundle.
- Extension production builds now strip `console.log` / `.debug` / `.info` / `.trace` via esbuild pure annotations; `console.error` and `console.warn` are kept, and the dev server is unaffected.
- `src-tauri/src/lib.rs` gained the dock, cooldesk, and widget command surfaces (~1,300 lines).

### Fixed
- **Auto-updater `latest.json` generation** in the release workflow. The publish step read a `.browserDownloadUrl` field that `gh release view` does not emit, producing the string `"null"`, which made `curl` fail to resolve a host and killed the job with exit 6. URLs are now built from the tag (draft asset URLs change on publish), signatures are fetched with an authenticated download, the `-nsis` / `-msi` platform keys are preserved so MSI installs can still update, and the step now fails loudly rather than publishing a release with a dead updater.
- Scroll behaviour on the workspace details view.
- Assorted dock and workspace layout fixes.

### Removed
- `CoolSearch.jsx` (~2,500 lines) and `ExpandedSearchPanel.jsx` — superseded by the unified `GlobalSpotlight`.

### Known issues
- **macOS auto-update is not yet functional.** The release workflow builds macOS with `--bundles dmg`, so no `.app.tar.gz` updater artifact is produced, and the Tauri updater cannot install from a `.dmg`. Windows updates are unaffected.

## [1.6.0] — 2026-07-15

### Added
- **Activity tracking engine** (`src-tauri/src/sidecar/sampler.rs`): the Rust backend now samples the focused window, idle state, and audio every 30 seconds and classifies time per app as *active*, *media*, or *passive media*. Daily usage is persisted as per-day JSON files under `sync-data/activity/` and exposed via `GET /activity/app-usage`.
- **Per-domain browsing time** (`src-tauri/src/sidecar/sites.rs`): dwell time per website, exposed via `GET /activity/site-usage`. Spans from the extension are clamped so multi-tab browsing no longer over-counts time (previously inflated up to ~15x).
- **Activity Overview dashboard** (`ActivityOverview.jsx`): a redesigned overview showing app and site usage built on the new activity endpoints.
- Project interview question bank design doc (`docs/PROJECT_INTERVIEW_BANK.md`) — foundation for the upcoming interview-based agent.

### Changed
- **Knowledge Graph rewrite**: `KnowledgeGraph.jsx` was substantially reworked (~730 lines refactored) with rendering and layout fixes, plus updated styling.
- Overview dashboard integrates the new activity data.

### Fixed
- Multiple knowledge-graph frontend bugs (layout, rendering glitches).
- Minor spotlight CSS issues.

## [1.5.0] — 2026-07-06

### Added
- **Web app widgets on the canvas** (`WebAppPreviews.jsx`, `src-tauri/src/webapp_embed.rs`): live web app tiles embedded in the workspace canvas using Win32 `--app` window glue-embedding, with orphan-window cleanup and fullscreen pan support.
- **Search click learning**: the ranker now learns which URL you pick for a given query (`POST /feedback/url-click`, `GET /feedback/url-boosts`) and boosts those results on future searches.
- **Agent quality test harness** (`scripts/test-agent.mjs`) for evaluating the cloud AI agent's answers.
- **Chrome Web Store auto-publish** workflow (`.github/workflows/extension-release.yml`) — extension releases are now published from CI.
- Feature-flag system (`src/config/features.js`).
- Work-lifecycle taxonomy data (`src/data/lifecycle.js`) — groundwork, not yet wired into the UI.

### Changed
- **Spotlight keyboard navigation overhaul**: Tab moves between result sections, ←/→ switches workspaces, `/u` `/a` `/f` scope filters, and a clearer selection color scheme.
- Team / P2P view temporarily hidden behind the `TEAM_FEATURE_ENABLED` flag (Ctrl+3, `/team`, Settings tab, and onboarding step all gated) to simplify the app.
- General CSS polish for spotlight and AI surfaces.

### Fixed
- Gemini 3 tool-call loop in the cloud agent (tool history is now passed as plain text so `thought_signature` round-trips correctly).
- Spotlight hover vs. keyboard scroll fight — hovering no longer hijacks the keyboard selection.
- Workspace switching via keyboard.

## [1.4.0] — 2026-06-25

### Added
- Search tab next to the activity feed in the new tab page.
- Homebrew distribution for macOS.

### Changed
- Redesigned search bar UI.
- Analytics endpoint now points at the Cloudflare Worker.

### Fixed
- macOS apps missing from search results (regression from an earlier commit).
- Startup issue caused by a stale local port — the app now kills leftover port bindings on launch.
- Memory usage improvements.

## [1.3.0] — 2026-06-20

### Added
- Anonymous usage analytics and update heartbeat.
- Windows Terminal and File Explorer windows are now captured by the app scanner, so they appear in search.
- Search and close buttons in the spotlight.
- Chrome-sync alarm in the extension with a tab-management UI alert.

### Changed
- Navigation controls with folder navigation buttons in CoolDesk; settings verified.

### Fixed
- Scanner issue with terminal/explorer window capture.

### Security
- Auth hardening and rate limiting on the local API.
