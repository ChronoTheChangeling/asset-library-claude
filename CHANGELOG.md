# Changelog — Asset Library (Claude)

## v1.5.1 — 2026-12-27

- **Chat portraits no longer lazy-load.** Foundry's Chat render waits for every image in the chat log, and an off-screen lazy portrait never finishes. That left the sidebar stuck on Chat in Foundry 14. Portraits now load immediately. Asset-browser thumbnails stay lazy.

## v1.4.1 — 2026-07-09

- **`/as` now works when typed into chat.** Two problems, both fixed:
  1. It stood down whenever the Cautious Gamemaster's Pack was *installed*, assuming CGMP
     would provide `/as` — it didn't. The command is now always active, gated only by a new
     **"Enable the /as command"** world setting (default on).
  2. The real blocker: Foundry v13's chat input classifies an unknown slash-command as
     "invalid" and throws **before** any `chatMessage` hook can intercept it — and it hands
     the handler HTML (`<p>/as …</p>`), not raw text. So no hook-based command could ever
     catch a typed `/as`. It's now handled by intercepting `ChatLog#processMessage`
     directly (stripping the HTML wrapper first), which is verified working end-to-end from
     the actual chat box. Chat Commander is still used for autocomplete when present.

## v1.4.0 — 2026-07-08

- **Bundled `/as` chat command** (no Cautious Gamemaster's Pack needed): speak as any
  name — `/as "Name" message` sends one message in that voice; `/as Name` (no message)
  sticks until `/as` alone clears it (a "Speaking as…" banner sits above the chat box
  while it's on). If an actor with that name exists, its portrait shows in chat. Who may
  use it is a world setting (default: GM only). When the Cautious Gamemaster's Pack is
  active, this command stays dormant and CGMP's `/as` keeps working; when Chat Commander
  is installed, the command registers through it (autocomplete included).
- **Configure Folders uses Windows Explorer**: Add Folder now opens the computer's own
  folder picker instead of Foundry's browser. Folders inside the Data directory are
  located and added automatically (verified against the server by name + contents, not
  guessed). Folders **outside** Data offer two one-click paths: **Import** (the images are
  copied into Foundry's `asset-imports/` automatically — nothing to run) or **Link** (a
  one-time junction command for a live, no-copy connection). Foundry's picker remains as a
  fallback button (browser-connected clients, empty folders).

## v1.3.0 — 2026-07-05 (code-review fixes)

- **Folder paths with commas now work**: the folder list is stored as a JSON array
  instead of a comma-joined string, so a folder like `Heroes, Villains` no longer
  corrupts into two phantom entries. Existing lists migrate automatically.
- **Removing a folder while the library panel is open** no longer leaves it showing the
  just-removed folder — the view falls back to a remaining folder (or the "no folders"
  message when the last one is removed).
- The Configure Folders dialog no longer re-opens itself if you close it before the file
  picker finishes, and opening it twice reuses the existing window.

## v1.2.0 — 2026-07-04

- **Folder picker in settings**: new **Configure Folders** button in module settings.
  Add folders by browsing to them with Foundry's file picker (no more hand-typed
  comma-separated paths), remove any with the × button, add as many as you like.
  Saves immediately and live-refreshes an open library panel on every client.

## v1.1.1 — 2026-07-02

- Compatibility shim: ApplicationV2 windows get a `bringToTop()` alias so older
  modules (e.g. Foundry Taskbar 5.x, verified only to v13) can raise them without
  throwing `bringToTop is not a function`.

## v1.1.0 — 2026-07-02

- **NEW: Chat portraits.** Messages display the speaking token's image (or the actor's
  portrait). `/as`-style alias messages sent with a token selected use that token's
  art, so players always see who is talking. World-setting toggle included.
- **NEW: What's-New popup** on first load of a new version.

## v1.0.0 — 2026-07-02

- Asset browser panel: root-folder dropdown, subfolder chips, breadcrumbs, filename
  filter, lazy-loading thumbnails; opens from the token toolbar, Ctrl+Shift+A, or
  `AssetLibrary.open()`.
- Drag & drop images onto the scene as **actorless one-square tokens**, grid-snapped
  and named after the file (with an automatic shared-pawn fallback if a system rejects
  actorless tokens).
- Configurable folder roots (comma-separated, under the Foundry Data directory);
  junctioned folders from outside the Data directory supported.
