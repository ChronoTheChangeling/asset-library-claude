# Asset Library (Claude)

A Roll20-style **asset library** for Foundry VTT: browse your image folders in a side
panel and drag pictures straight onto the scene, where they land as **tokens with no
actor behind them** — perfect for a DM populating maps with slice-of-life townsfolk,
props, and one-off characters without cluttering the Actors directory.

## Installation

1. Extract this zip into your Foundry data folder so you end up with
   `Data/modules/asset-library-claude/module.json`.
2. Launch your world → Settings → Manage Modules → enable **Asset Library (Claude)**.
3. Module settings → **Configure Folders**: click **Add Folder…** and browse to any
   folder under your Foundry `Data` directory (add as many as you like; remove one
   with its × button). Missing folders are simply skipped with a note.

Works on Foundry **v13 and v14**. Built and tested with dnd5e, but nothing about the
browser is system-specific.

### Native `/as` (no other module required)

Typed `/as` is handled inside this module by intercepting `ChatLog#processMessage`
(ProseMirror wraps input in HTML; the `chatMessage` hook is too late for unknown
slash commands). Chat Commander is optional for autocomplete only.

## Features

- **Asset browser panel** (docked toward the right): root-folder dropdown, subfolder
  chips, breadcrumb navigation, filename filter, and lazy-loading preview thumbnails.
  Reads your folders live — no indexing step; hit refresh after adding files.
- **Drag → drop = actorless token.** Any image dragged onto the scene becomes a
  one-grid-square token, snapped to the cell, named after its file — movable and
  selectable like any token, with **no actor document created**. Select it and type in
  chat to speak as it. (If a system ever refuses actorless tokens, a single shared
  blank pawn actor is created once and reused — never one actor per drop.)
- **Chat portraits**: chat messages show the speaker's image so players can see who is
  talking — the speaking token's art, the actor's portrait, or (for `/as`-style alias
  messages, e.g. from Cautious Gamemaster's Pack) the token you had selected when you
  sent it. Toggle in module settings.
- **Three ways to open**: the images button in the token toolbar, **Ctrl+Shift+A**, or
  `AssetLibrary.open()` from a macro.
- **Folders outside Foundry**: point a junction/symlink inside `Data` at any folder on
  your machine and add it via Configure Folders. On Windows:
  `New-Item -ItemType Junction -Path "<Data>\my-pictures" -Target "C:\Users\you\Pictures"`

## Tips

- Token nameplates come from the file name — name your files what the character should
  be called ("Bartender.png") and the nameplate, chat attribution, and portraits all
  follow.
- Pair with **Cautious Gamemaster's Pack** (requires libWrapper) for Roll20's `/as`
  command: select the token, then `/as (Garlic Vendor) Fresh garlic!` — the message
  shows the name *and* the token's picture. Note CGMP treats only the first word as
  the name unless you wrap it in parentheses.
