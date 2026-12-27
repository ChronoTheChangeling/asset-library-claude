/**
 * Asset Library (Claude)
 * A Roll20-style asset panel: browse configured image folders in a docked-right
 * window, preview thumbnails, and drag any image onto the scene where it lands
 * as an ACTORLESS token (verified working on Foundry v14 + dnd5e 5.3: the token
 * renders, moves, selects, and chat-attributes by its token name with
 * actorId=null). If a system ever rejects actorless tokens, a single unnamed
 * fallback actor is created once and reused — never one actor per token.
 */

const ALC = {
  ID: "asset-library-claude",
  IMAGE_RX: /\.(png|jpe?g|webp|gif|svg|avif)(\?.*)?$/i,
  app: null,

  prettyName(src) {
    let base = src.split("/").pop() ?? "Token";
    try { base = decodeURIComponent(base); } catch (e) {}
    base = base.replace(ALC.IMAGE_RX, "");
    base = base.replace(/[-_]+/g, " ").trim();
    // Hash-looking file names stay as-is but shortened for the nameplate
    if (/^[A-Za-z0-9+]{25,}$/.test(base)) base = base.slice(0, 12) + "…";
    return base || "Token";
  },

  roots() {
    // Stored as a JSON array so folder paths may legitimately contain commas
    // (e.g. "Heroes, Villains"). The pre-1.3 format was a bare comma-separated
    // string (and so is the registered default), so fall back to comma-split when
    // the value isn't JSON — it gets re-saved as JSON on the next edit.
    const raw = game.settings.get(ALC.ID, "roots") ?? "";
    let list = null;
    try { const p = JSON.parse(raw); if (Array.isArray(p)) list = p; } catch (e) {}
    if (list === null) list = String(raw).split(",");
    return list.map(s => String(s).trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
  },

  filePicker() {
    return foundry.applications?.apps?.FilePicker?.implementation ?? FilePicker;
  },

  /** Place a dropped library image as a token. Actorless first, fallback pawn second. */
  async placeToken({ src, name, x, y }) {
    const scene = canvas.scene;
    if (!scene) return void ui.notifications.warn("No active scene to drop onto.");

    // Snap the 1x1 token into the grid cell under the cursor
    let tl = { x: x - scene.grid.size / 2, y: y - scene.grid.size / 2 };
    try { tl = canvas.grid.getTopLeftPoint({ x, y }); } catch (e) {}

    const tokenData = {
      name: name || ALC.prettyName(src),
      texture: { src },
      x: tl.x, y: tl.y, width: 1, height: 1,
      displayName: CONST.TOKEN_DISPLAY_MODES.HOVER,
      disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL,
      flags: { [ALC.ID]: { src } }
    };

    try {
      // Primary path: NO actor at all (goal of this module)
      return await scene.createEmbeddedDocuments("Token", [tokenData]);
    } catch (err) {
      console.warn(`${ALC.ID} | actorless token rejected, using fallback pawn:`, err);
    }

    // Fallback: one shared, effectively-unnamed pawn actor (created once, reused)
    try {
      let pawn = game.actors.get(game.settings.get(ALC.ID, "pawnId") ?? "");
      if (!pawn) {
        // Zero-width space: satisfies "name required" while displaying as blank
        pawn = await Actor.create({ name: "​", type: "npc" })
          .catch(() => Actor.create({ name: "-", type: "npc" }));
        await game.settings.set(ALC.ID, "pawnId", pawn.id);
      }
      tokenData.actorId = pawn.id;
      tokenData.actorLink = false;
      return await scene.createEmbeddedDocuments("Token", [tokenData]);
    } catch (err) {
      console.error(`${ALC.ID} | token creation failed entirely:`, err);
      ui.notifications.error("Asset Library: could not create the token (see console).");
    }
  }
};

/* ────────────────────────────────────────────────────────────────────────── */

class AssetLibraryApp extends foundry.applications.api.ApplicationV2 {

  static DEFAULT_OPTIONS = {
    id: "asset-library-claude",
    classes: ["asset-library-claude"],
    tag: "div",
    window: { title: "Asset Library (Claude)", resizable: true, minimizable: true, frame: true },
    position: { width: 430, height: 660 }
  };

  constructor(options = {}) {
    super(options);
    this._root = null;      // current root folder
    this._path = null;      // current browse path (root or deeper)
    this._filter = "";      // name filter for the current folder
  }

  /** Open docked toward the right edge, clear of the sidebar. */
  static open() {
    if (!ALC.app) ALC.app = new AssetLibraryApp();
    const left = Math.max(20, window.innerWidth - 430 - 330);
    ALC.app.render(true, { position: { left, top: 45 } });
    return ALC.app;
  }

  async _prepareContext(options) {
    const roots = ALC.roots();
    // When the current root is removed (or was never set), fall back to the first
    // remaining root AND reset the browse path — otherwise the panel keeps showing a
    // folder that's no longer in the list (its files still exist on disk) under an
    // unrelated root, with a bogus breadcrumb. Removing the last root leaves both null,
    // which correctly falls through to the "No folders configured" branch below.
    if (!this._root || !roots.includes(this._root)) { this._root = roots[0] ?? null; this._path = this._root; }
    // Also reset if the path drifted outside the current root for any other reason.
    if (this._path && this._root && this._path !== this._root && !this._path.startsWith(this._root + "/")) this._path = this._root;
    if (!this._path) this._path = this._root;

    let dirs = [], files = [], error = null;
    if (this._path) {
      try {
        const res = await ALC.filePicker().browse("data", this._path);
        dirs = res.dirs.map(d => ({
          path: d,
          name: (() => { try { return decodeURIComponent(d.split("/").pop()); } catch (e) { return d.split("/").pop(); } })()
        })).sort((a, b) => a.name.localeCompare(b.name));
        files = res.files.filter(f => ALC.IMAGE_RX.test(f)).map(f => ({
          src: f,
          name: ALC.prettyName(f)
        }));
        const flt = this._filter.trim().toLowerCase();
        if (flt) files = files.filter(f => f.name.toLowerCase().includes(flt));
        files.sort((a, b) => a.name.localeCompare(b.name));
      } catch (e) {
        error = `Cannot browse "${this._path}" — check the folder list in module settings (Configure Folders).`;
      }
    } else {
      error = "No folders configured. Use Configure Settings → Asset Library (Claude) → Configure Folders to add some.";
    }

    // Breadcrumbs from root → current path
    const crumbs = [];
    if (this._root && this._path) {
      const rootParts = this._root.split("/");
      const parts = this._path.split("/");
      for (let i = rootParts.length - 1; i < parts.length; i++) {
        crumbs.push({
          path: parts.slice(0, i + 1).join("/"),
          label: (() => { try { return decodeURIComponent(parts[i]); } catch (e) { return parts[i]; } })(),
          last: i === parts.length - 1
        });
      }
    }

    return {
      roots: roots.map(r => ({ name: r, selected: r === this._root })),
      crumbs, dirs, files, error,
      filter: this._filter,
      count: files.length
    };
  }

  async _renderHTML(context, options) {
    return await foundry.applications.handlebars.renderTemplate(
      `modules/${ALC.ID}/templates/browser.hbs`, context);
  }

  _replaceHTML(result, content, options) { content.innerHTML = result; }

  async _onRender(context, options) {
    const html = this.element;

    html.querySelector("[name='root']")?.addEventListener("change", ev => {
      this._root = ev.target.value;
      this._path = this._root;
      this._filter = "";
      this.render();
    });

    html.querySelector("[name='filter']")?.addEventListener("input", ev => {
      this._filter = ev.target.value;
      clearTimeout(this._filterDebounce);
      this._filterDebounce = setTimeout(() => this.render(), 250);
    });

    html.querySelector("[data-action='refresh']")?.addEventListener("click", () => this.render());
    html.querySelector("[data-action='up']")?.addEventListener("click", () => {
      if (!this._path || this._path === this._root) return;
      this._path = this._path.split("/").slice(0, -1).join("/");
      this.render();
    });

    html.querySelectorAll("[data-action='dir']").forEach(el =>
      el.addEventListener("click", () => {
        this._path = el.dataset.path;
        this._filter = "";
        this.render();
      })
    );
    html.querySelectorAll("[data-action='crumb']").forEach(el =>
      el.addEventListener("click", () => {
        this._path = el.dataset.path;
        this.render();
      })
    );

    // The drag: standard HTML5 drag whose payload our dropCanvasData hook consumes
    html.querySelectorAll(".alc-item").forEach(el => {
      el.addEventListener("dragstart", ev => {
        ev.dataTransfer.setData("text/plain", JSON.stringify({
          type: ALC.ID,
          src: el.dataset.src,
          name: el.dataset.name
        }));
        const img = el.querySelector("img");
        if (img) ev.dataTransfer.setDragImage(img, 30, 30);
      });
    });
  }
}

/* ────────────────────────────────────────────────────────────────────────── */

/**
 * Folder manager opened from module settings ("Configure Folders" button).
 * Lists the configured root folders with a remove button each, and adds new
 * ones through Foundry's own FilePicker in folder mode — no more hand-typed
 * comma-separated paths. Saves immediately; an open browser refreshes live.
 */
class AssetFolderConfig extends foundry.applications.api.ApplicationV2 {

  static DEFAULT_OPTIONS = {
    id: "alc-folder-config",
    classes: ["asset-library-claude", "alc-folder-config"],
    tag: "div",
    window: { title: "Asset Library — Folders", resizable: false },
    position: { width: 460, height: "auto" }
  };

  async _prepareContext(options) { return {}; }

  async _renderHTML(context, options) {
    const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    const rows = ALC.roots().map(r => `
      <li class="alc-folder-row">
        <i class="fa-solid fa-folder"></i>
        <span class="alc-folder-path" title="${esc(r)}">${esc(r)}</span>
        <button type="button" class="alc-folder-remove" data-root="${esc(r)}" title="Remove this folder">
          <i class="fa-solid fa-xmark"></i>
        </button>
      </li>`).join("");
    return `
      <div class="alc-folder-body">
        <p class="notes">The Asset Library browses these folders (under your Foundry
        <b>Data</b> directory — junctions to folders elsewhere on the machine work too).</p>
        <ul class="alc-folder-list">
          ${rows || `<li class="alc-folder-empty">No folders configured yet — add one below.</li>`}
        </ul>
        <div class="alc-folder-actions">
          <button type="button" data-action="addFolder">
            <i class="fa-brands fa-windows"></i> Add Folder (Windows Explorer)…
          </button>
          <button type="button" data-action="addFolderFoundry" title="Use Foundry's built-in folder browser instead (works from any device)">
            <i class="fa-solid fa-folder-plus"></i> Foundry picker
          </button>
        </div>
        <input type="file" webkitdirectory hidden data-alc-dirpick>
      </div>`;
  }

  _replaceHTML(result, content, options) { content.innerHTML = result; }

  async _saveRoots(roots) {
    await game.settings.set(ALC.ID, "roots", JSON.stringify(roots));
    if (this.rendered) this.render(); // guard: the FilePicker callback may fire after the dialog is closed
  }

  _onRender(context, options) {
    const html = this.element;

    // Primary: the OS folder picker (user request 2026-07-08 — "Foundry's explorer is
    // messed up and too restrictive"). A hidden webkitdirectory input opens Windows
    // Explorer; the picked folder is located inside the Data tree by matching path
    // suffixes against the server, or routed to the junction helper when outside.
    html.querySelector("[data-action='addFolder']")?.addEventListener("click", () => {
      html.querySelector("[data-alc-dirpick]")?.click();
    });
    html.querySelector("[data-alc-dirpick]")?.addEventListener("change", async ev => {
      const files = Array.from(ev.target.files ?? []);
      ev.target.value = ""; // same-folder re-pick must re-fire next time
      await this._handleNativePick(files);
    });

    // Fallback: Foundry's own picker (browser-connected clients, or if the OS
    // dialog can't reveal where the folder lives).
    html.querySelector("[data-action='addFolderFoundry']")?.addEventListener("click", () => {
      this._addViaFoundryPicker();
    });

    html.querySelectorAll(".alc-folder-remove").forEach(btn =>
      btn.addEventListener("click", async () => {
        await this._saveRoots(ALC.roots().filter(r => r !== btn.dataset.root));
      })
    );
  }

  _addViaFoundryPicker() {
    const FP = ALC.filePicker();
    const fp = new FP({
      type: "folder",
      current: "",
      callback: async (path) => {
        if ((fp.activeSource ?? "data") !== "data") {
          return void ui.notifications.warn("Asset Library: pick a folder from the Data source.");
        }
        const clean = (path ?? "").trim().replace(/^\/+|\/+$/g, "");
        if (!clean) {
          return void ui.notifications.warn("Asset Library: pick a subfolder — not the Data root itself.");
        }
        await this._addRoot(clean);
      }
    });
    fp.render(true);
  }

  async _addRoot(clean) {
    const roots = ALC.roots();
    if (roots.includes(clean)) {
      return void ui.notifications.info("Asset Library: that folder is already in the list.");
    }
    roots.push(clean);
    await this._saveRoots(roots);
    ui.notifications.info(`Asset Library: added "${clean}".`);
  }

  /** A folder was picked in the OS dialog. Figure out where it lives and add it.
   *  Modern Electron (Foundry v14) removed File.path, so the absolute location is
   *  usually unreadable — but webkitRelativePath still gives the folder's NAME and
   *  CONTENTS, which is enough to FIND it inside the Data tree via the server.
   *  Route: absolute path known → suffix-match it; unknown → search Data for a
   *  same-named folder with matching contents; not found → junction dialog. */
  async _handleNativePick(files) {
    if (!files.length) {
      return void ui.notifications.warn(
        "Asset Library: that folder shows no files, so its identity can't be read from " +
        "the picker. Use the Foundry picker button for empty folders.");
    }
    const rel = files[0].webkitRelativePath || "";
    const folderName = rel.split("/")[0] || "";
    if (!folderName) return void this._addViaFoundryPicker();

    // Top-level entry names of the picked folder (to verify candidate matches).
    // Lowercased: the OS picker and Foundry's server may disagree on case.
    const topFiles = new Set(), topDirs = new Set();
    for (const f of files) {
      const parts = (f.webkitRelativePath || "").split("/");
      if (parts.length === 2) topFiles.add(parts[1].toLowerCase());
      else if (parts.length > 2) topDirs.add(parts[1].toLowerCase());
    }

    // Older Electron exposes the absolute OS path — use it when present.
    const abs = (files[0].path || "").replace(/\\/g, "/");
    if (abs && abs.toLowerCase().endsWith(rel.toLowerCase())) {
      const folderAbs = abs.slice(0, abs.length - rel.length) + folderName;
      const mapped = await this._suffixMatch(folderAbs, topFiles, topDirs);
      if (mapped) return void this._addRoot(mapped);
      return void this._junctionDialog(folderAbs);
    }

    // No absolute path (Foundry v14 Electron): search the Data tree instead.
    ui.notifications.info(`Asset Library: locating "${folderName}" in your Data folder…`);
    const found = await this._findInDataTree(folderName, topFiles, topDirs);
    if (found) {
      // browse() returns URL-encoded paths; store the DECODED form so this root matches
      // the decoded paths from the Foundry picker / manual entry (no "%20" labels, no
      // duplicate root when the same folder is later added the other way).
      const decoded = found.split("/").map(s => { try { return decodeURIComponent(s); } catch (e) { return s; } }).join("/");
      return void this._addRoot(decoded);
    }
    this._outsideDataDialog(files, folderName);
  }

  /** The picked folder isn't inside Data. Since the OS picker already handed us every
   *  file in it, the ZERO-STEP fix is to import the images into Data automatically
   *  (user request 2026-07-08: "the command and links should just run automatically").
   *  The junction stays as the advanced no-copy, live-synced alternative. */
  _outsideDataDialog(files, folderName) {
    const imgs = files.filter(f => ALC.IMAGE_RX.test(f.name));
    const mb   = imgs.reduce((s, f) => s + (f.size || 0), 0) / (1024 * 1024);
    const esc  = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    foundry.applications.api.DialogV2.wait({
      window: { title: "Asset Library — folder is outside Foundry" },
      position: { width: 540 },
      content: `
        <p><b>${esc(folderName)}</b> isn't inside Foundry's <b>Data</b> folder, so Foundry
        can't show it in place. Two ways to get it in:</p>
        <p><b>Import (automatic):</b> copy its <b>${imgs.length}</b> image${imgs.length === 1 ? "" : "s"}
        (${mb.toFixed(mb >= 10 ? 0 : 1)} MB) into Foundry now — nothing to run, done in one click.
        Images you add to the original folder later won't appear until you import again.</p>
        <p><b>Link (advanced):</b> a one-time command creates a live link — no copying, new
        files show up automatically.</p>`,
      buttons: [
        { action: "import", label: `Import ${imgs.length} images now`, icon: "fa-solid fa-file-import", default: true },
        { action: "link",   label: "Link it instead", icon: "fa-solid fa-link" },
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
      ],
      rejectClose: false
    }).then(choice => {
      if (choice === "import")    this._importPickedFolder(imgs, folderName);
      else if (choice === "link") this._junctionDialog(null, folderName);
    });
  }

  /** Copy the picked images into Data/asset-imports/<name>/ (recreating subfolders)
   *  and add that as a library root. Chunked uploads with a progress bar. */
  async _importPickedFolder(imgs, folderName) {
    if (!imgs.length) return void ui.notifications.warn("Asset Library: no image files found in that folder.");
    const safe    = folderName.replace(/[^\w\- ]+/g, "").trim() || "import";
    const baseDir = `asset-imports/${safe}`;
    const FP      = ALC.filePicker();
    const mkdir   = async p => { try { await FP.createDirectory("data", p); } catch (e) { /* exists */ } };
    await mkdir("asset-imports");
    await mkdir(baseDir);

    // Rebuild the subfolder tree (webkitRelativePath = "<picked>/<sub>/file.png").
    const rels = imgs.map(f => {
      const parts = (f.webkitRelativePath || f.name).split("/");
      return { file: f, sub: parts.slice(1, -1).join("/") };
    });
    const dirs = [...new Set(rels.map(r => r.sub).filter(Boolean))]
      .sort((a, b) => a.split("/").length - b.split("/").length);
    for (const d of dirs) {
      const parts = d.split("/");
      for (let i = 1; i <= parts.length; i++) await mkdir(`${baseDir}/${parts.slice(0, i).join("/")}`);
    }

    // Modern progress notification (v13+); SceneNavigation.displayProgressBar is
    // deprecated. Falls back silently — the bar is cosmetic, the import runs regardless.
    let notif = null;
    try { notif = ui.notifications.notify(`Asset Library: importing "${safe}"…`, "info", { progress: true }); } catch (e) {}
    const bar = pct => { try { notif?.update({ pct: pct / 100, message: `Importing "${safe}"… ${pct}%` }); } catch (e) {} };
    let done = 0, failed = 0;
    bar(0);
    const CHUNK = 4;
    for (let i = 0; i < rels.length; i += CHUNK) {
      await Promise.all(rels.slice(i, i + CHUNK).map(async r => {
        try {
          await FP.upload("data", r.sub ? `${baseDir}/${r.sub}` : baseDir, r.file, {}, { notify: false });
          done++;
        } catch (e) { failed++; console.warn(`${ALC.ID} | import failed for ${r.file.name}:`, e); }
      }));
      bar(Math.round(100 * (done + failed) / rels.length));
    }
    bar(100);
    ui.notifications.info(`Asset Library: imported ${done} image${done === 1 ? "" : "s"} into "${baseDir}"` +
      (failed ? ` — ${failed} failed (see console).` : "."));
    if (done) await this._addRoot(baseDir);
  }

  /** files[0].path was available: try ever-longer path suffixes against the server. */
  async _suffixMatch(folderAbs, topFiles, topDirs) {
    const segs = folderAbs.split("/").filter(s => s && !/^[A-Za-z]:$/.test(s));
    for (let i = 1; i <= Math.min(segs.length, 8); i++) {
      const candidate = segs.slice(-i).join("/");
      if (await this._verifyDataFolder(candidate, topFiles, topDirs)) return candidate;
    }
    return null;
  }

  /** Does data/<path> exist AND look like the picked folder? Case-insensitive (the OS
   *  picker and the server may disagree on case), and when the picked folder has 2+
   *  readable entries a single shared name isn't enough — common names like cover.jpg
   *  would match the wrong folder. Unverifiable picks pass on existence alone. */
  async _verifyDataFolder(path, topFiles, topDirs) {
    let res;
    try { res = await ALC.filePicker().browse("data", path); } catch (e) { return false; }
    const base = p => {
      const b = p.replace(/\/+$/, "").split("/").pop();
      try { return decodeURIComponent(b).toLowerCase(); } catch (e) { return b.toLowerCase(); }
    };
    const total = topFiles.size + topDirs.size;
    if (total === 0) return true;
    const hits = (res.files ?? []).filter(f => topFiles.has(base(f))).length +
                 (res.dirs  ?? []).filter(d => topDirs.has(base(d))).length;
    return hits >= Math.min(2, total);
  }

  /** Breadth-first search of the Data tree for a folder named `name` whose contents
   *  match the picked folder. Skips the huge software trees (modules/systems/worlds)
   *  — asset roots live in user folders; the Foundry-picker fallback covers the rest.
   *  Bounded: depth ≤ 4, ≤ 80 directory listings. */
  async _findInDataTree(name, topFiles, topDirs) {
    const SKIP = new Set(["modules", "systems", "worlds"]);
    const lcName = name.toLowerCase();
    const base = p => { const b = p.replace(/\/+$/, "").split("/").pop(); try { return decodeURIComponent(b); } catch (e) { return b; } };
    const queue = [{ path: "", depth: 0 }];
    let budget = 80;
    while (queue.length && budget > 0) {
      const { path, depth } = queue.shift();
      let res;
      try { budget--; res = await ALC.filePicker().browse("data", path); } catch (e) { continue; }
      for (const d of (res.dirs ?? [])) {
        const b = base(d);
        if (!path && SKIP.has(b)) continue;
        if (b.toLowerCase() === lcName && await this._verifyDataFolder(d, topFiles, topDirs)) return d;
        if (depth + 1 <= 4) queue.push({ path: d, depth: depth + 1 });
      }
    }
    return null;
  }

  /** The picked folder isn't reachable inside Foundry's Data directory. Offer the
   *  standard fix: an NTFS junction inside Data. When Electron hid the absolute
   *  path (folderAbs=null), the dialog asks for it — Explorer's address bar has it. */
  _junctionDialog(folderAbs, folderName = null) {
    const known   = !!folderAbs;
    const winPath = known ? folderAbs.replace(/\//g, "\\") : "";
    const name    = ((folderName ?? folderAbs?.split("/").pop()) || "folder")
      .replace(/[^\w\- ]+/g, "").trim() || "folder";
    const base = (game.settings.get(ALC.ID, "junctionBase") || "%LOCALAPPDATA%\\FoundryVTT\\Data").replace(/[\\/]+$/, "");
    const makeCmd = src => `cmd /c mklink /J "${base}\\asset-links\\${name}" "${src.trim().replace(/[\\/]+$/, "")}"`;
    const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
    foundry.applications.api.DialogV2.wait({
      window: { title: "Asset Library — folder is outside Foundry" },
      position: { width: 580 },
      content: `
        <p><b>${esc(known ? winPath : folderName)}</b> ${known ? "is" : "wasn't found in your <b>Data</b> folder, so it's probably"}
        outside Foundry's <b>Data</b> directory — Foundry's server can't show images from it directly.</p>
        ${known ? "" : `<p>Paste the folder's location (open it in Explorer, click the address bar, copy):</p>
        <input type="text" data-alc-abs placeholder="C:\\Users\\you\\Pictures\\${esc(name)}"
               style="width:100%;font-family:monospace;font-size:0.85em;">`}
        <p>The fix is a one-time <b>junction</b> (a folder shortcut Windows treats as real).
        Copy the command, paste it into a Command Prompt on the Foundry machine, press
        Enter, then click <b>I ran it</b>:</p>
        <input type="text" readonly data-alc-cmd value="${esc(known ? makeCmd(winPath) : "")}"
               placeholder="(paste the folder location above first)"
               style="width:100%;font-family:monospace;font-size:0.85em;" onclick="this.select()">
        <p class="notes">Deep inside Data instead (more than 4 folders down)? Use the
        Foundry picker button. Non-standard install? Set "Junction target base" in module
        settings first.</p>`,
      render: (ev, dialog) => {
        const el  = dialog.element ?? dialog;
        const cmd = () => el.querySelector("[data-alc-cmd]");
        el.querySelector("[data-alc-abs]")?.addEventListener("input", e => {
          const c = cmd(); if (c) c.value = e.target.value.trim() ? makeCmd(e.target.value) : "";
        });
        // Copy is an IN-CONTENT button (not a dialog button) so clicking it never
        // closes the dialog or discards the pasted path — the whole point of the fix.
        el.querySelector("[data-alc-copy]")?.addEventListener("click", async () => {
          const val = cmd()?.value?.trim();
          if (!val) return void ui.notifications.warn("Asset Library: paste the folder location first.");
          try { await navigator.clipboard.writeText(val); ui.notifications.info("Asset Library: command copied — paste it into a Command Prompt."); }
          catch (e) { ui.notifications.warn("Copy failed — click the command text and copy manually."); }
        });
      },
      buttons: [
        { action: "done", label: "I ran it — add the folder", icon: "fa-solid fa-check", default: true },
        { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
      ],
      rejectClose: false
    }).then(async choice => {
      if (choice !== "done") return;
      const target = `asset-links/${name}`;
      try {
        await ALC.filePicker().browse("data", target);
        await this._addRoot(target);
      } catch (e) {
        ui.notifications.warn(`Asset Library: "${target}" isn't visible yet — run the command first, then try again.`);
        this._junctionDialog(folderAbs, folderName);
      }
    });
  }
}

/* ────────────────────────────────────────────────────────────────────────── */

Hooks.once("init", () => {
  // Compat shim: older modules (e.g. Foundry Taskbar 5.x) call AppV1's
  // bringToTop() on every window, but ApplicationV2 renamed it bringToFront()
  // in v13 — raising any V2 window (sheets, our panel, the wizards) threw
  // "bringToTop is not a function". Alias it when missing.
  const V2 = foundry.applications?.api?.ApplicationV2;
  if (V2 && !V2.prototype.bringToTop) {
    V2.prototype.bringToTop = function (...args) { return this.bringToFront?.(...args); };
  }

  // Storage stays a comma-separated string for backward compatibility, but the
  // raw text field is hidden — folders are managed via the Configure Folders
  // dialog below. onChange live-refreshes any open browser on every client.
  game.settings.register(ALC.ID, "roots", {
    scope: "world", config: false, type: String,
    default: "Tokens,external-pictures,Pictures,Maps,assets",
    onChange: () => { if (ALC.app?.rendered) ALC.app.render(); }
  });
  game.settings.registerMenu(ALC.ID, "folderConfig", {
    name: "Asset Folders",
    label: "Configure Folders",
    hint: "Choose which folders the Asset Library shows — add as many as you like, remove any with the × button.",
    icon: "fa-solid fa-folder-tree",
    type: AssetFolderConfig,
    restricted: true
  });
  game.settings.register(ALC.ID, "chatPortraits", {
    name: "Token portraits in chat",
    hint: "Show the speaking token's image next to chat messages — including /as messages sent while a token is selected — so players can see who is talking.",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(ALC.ID, "asEnabled", {
    name: "Enable the /as command",
    hint: "Turn the bundled /as speak-as command on. Turn this OFF only if another module (e.g. the Cautious Gamemaster's Pack) already provides a /as you'd rather use.",
    scope: "world", config: true, type: Boolean, default: true,
    onChange: () => ui.notifications.info("Asset Library: reload (F5) for the /as change to take effect.")
  });
  game.settings.register(ALC.ID, "asPermission", {
    name: "/as chat command: who may use it",
    hint: "Speak as any name with /as \"Name\" message (one-shot) or /as Name (sticky until /as alone). Gates the /as UI, not the chat protocol — non-GMs still can't impersonate the GM or another player by name. Only active when the Cautious Gamemaster's Pack isn't providing /as.",
    scope: "world", config: true, type: String, default: "4",
    choices: { "4": "GM only", "3": "Assistant GM and up", "2": "Trusted players and up", "1": "Everyone" }
  });
  game.settings.register(ALC.ID, "junctionBase", {
    name: "Junction target base (advanced)",
    hint: "Only used to compose the one-line junction command shown when you pick a folder outside Foundry's Data directory. The default fits a standard Windows install.",
    scope: "world", config: true, type: String, default: "%LOCALAPPDATA%\\FoundryVTT\\Data"
  });
  game.settings.register(ALC.ID, "pawnId", {
    scope: "world", config: false, type: String, default: ""
  });
  game.settings.register(ALC.ID, "changelogSeen", {
    scope: "client", config: false, type: String, default: ""
  });

  game.keybindings.register(ALC.ID, "toggle", {
    name: "Open the Asset Library",
    editable: [{ key: "KeyA", modifiers: ["Control", "Shift"] }],
    onDown: () => { AssetLibraryApp.open(); }
  });
});

// The canvas drop: claim only our own payloads, leave everything else alone.
Hooks.on("dropCanvasData", (cv, data) => {
  if (data?.type !== ALC.ID) return true;
  ALC.placeToken(data);
  return false;
});

// A button tool inside the TOKEN controls (no custom layer — reliable on v14).
// v13+ fires onChange for button tools; older cores used onClick. Register both.
Hooks.on("getSceneControlButtons", (controls) => {
  const tokensCtl = Array.isArray(controls)
    ? controls.find(c => ["token", "tokens"].includes(c.name))
    : (controls.tokens ?? controls.token);
  if (!tokensCtl) return;
  const tool = {
    name: "asset-library-claude",
    title: "Asset Library (Claude)",
    icon: "fa-solid fa-images",
    button: true,
    order: 999,
    onChange: () => AssetLibraryApp.open(),
    onClick: () => AssetLibraryApp.open()
  };
  if (Array.isArray(tokensCtl.tools)) tokensCtl.tools.push(tool);
  else tokensCtl.tools["asset-library-claude"] = tool;
});

/* ── Chat portraits: show WHO is talking ─────────────────────────────────────
   dnd5e renders no speaker image for token/alias messages. At send time we
   resolve the best portrait and stamp it on the message as a flag (so every
   client renders the same image even if the token is later deleted):
     1. the message's token speaker (select a token, type — incl. actorless ones)
     2. the sender's currently SELECTED token when speaking under a different
        alias (covers Cautious GM Pack's "/as Name message")
     3. the speaker actor's portrait
   Old messages without the flag fall back to live speaker resolution. */

ALC.resolveSpeakerImage = function (speaker) {
  const sp = speaker ?? {};
  if (sp.scene && sp.token) {
    const src = game.scenes.get(sp.scene)?.tokens.get(sp.token)?.texture?.src;
    if (src) return src;
  }
  if (sp.actor) return game.actors.get(sp.actor)?.img ?? null;
  return null;
};

Hooks.on("preCreateChatMessage", (doc) => {
  try {
    if (!game.settings.get(ALC.ID, "chatPortraits")) return;
    if (foundry.utils.getProperty(doc, `flags.${ALC.ID}.portrait`)) return;
    let src = ALC.resolveSpeakerImage(doc.speaker);
    // "/as Alias" keeps no token speaker -- use the selected token when the
    // message is clearly spoken in another voice (alias differs from the user)
    if (!src) {
      const alias = doc.speaker?.alias;
      const controlled = canvas?.tokens?.controlled ?? [];
      if (controlled.length === 1 && alias && alias !== game.user.name) {
        src = controlled[0].document?.texture?.src ?? null;
      }
    }
    if (src) doc.updateSource({ [`flags.${ALC.ID}.portrait`]: src });
  } catch (e) { /* never block chat */ }
});

Hooks.on("renderChatMessageHTML", (message, html) => {
  try {
    if (!game.settings.get(ALC.ID, "chatPortraits")) return;
    const header = html.querySelector(".message-header");
    if (!header || header.querySelector("img")) return; // another module already added one
    const src = message.getFlag(ALC.ID, "portrait") ?? ALC.resolveSpeakerImage(message.speaker);
    if (!src) return;
    const img = document.createElement("img");
    img.className = "alc-portrait";
    img.src = src;
    img.alt = message.alias ?? "";
    // Eager load: Foundry waits for every chat image before Chat finishes rendering.
    // Lazy portraits stay incomplete off-screen and leave the sidebar unable to switch tabs.
    img.loading = "eager";
    header.prepend(img);
  } catch (e) {}
});

/* ── /as chat command (bundled — no Cautious Gamemaster's Pack needed) ────────
   User spec 2026-07-08:
   - One-shot:  /as "Old Man Jenkins" Hello there.   (quotes for multi-word names)
                /as Jenkins Hello there.             (single-word name, message after)
   - Sticky:    /as Old Man Jenkins                  (NO message → every plain chat
                message goes out as that name)  ·    /as   alone (or /as off) clears it.
   - Permission is a world setting (default GM only) — role-gated per user.
   - If an actor with the alias exists, it becomes the speaker so its portrait shows.
   - DORMANT when the Cautious Gamemaster's Pack is active (that module already owns
     /as — e.g. on the home world); friends' worlds without CGMP get this version.
   - Registers through Chat Commander (autocomplete) when present, else a raw hook. */

ALC.cgmpActive = () =>
  ["CautiousGamemastersPack", "cautious-gamemasters-pack"].some(id => game.modules.get(id)?.active);

ALC.asAllowed = () => {
  const need = parseInt(game.settings.get(ALC.ID, "asPermission") ?? "4") || 4;
  return (game.user?.role ?? 0) >= need;
};

ALC._speakAs = null; // sticky alias for THIS client (per-user, per-session)

/** Parse the text after "/as". Returns {mode:"clear"} | {mode:"oneshot",name,message} | {mode:"sticky",name}. */
ALC.parseAs = (raw) => {
  const text = (raw ?? "").trim();
  if (!text || /^off$/i.test(text)) return { mode: "clear" };
  const quoted = text.match(/^"([^"]+)"\s*(.*)$/s) ?? text.match(/^'([^']+)'\s*(.*)$/s);
  if (quoted) {
    const name = quoted[1].trim(), rest = quoted[2].trim();
    return rest ? { mode: "oneshot", name, message: rest } : { mode: "sticky", name };
  }
  const space = text.search(/\s/);
  if (space === -1) return { mode: "sticky", name: text };
  // Unquoted with more words: first word is the name, the rest is the message.
  // (Multi-word sticky names need quotes: /as "Old Man Jenkins")
  return { mode: "oneshot", name: text.slice(0, space).trim(), message: text.slice(space + 1).trim() };
};

/** Non-GMs may not impersonate the GM or another connected user by name — the one
 *  impersonation a private table actually cares about. (This is a client-side courtesy
 *  guard, not a hard boundary: Foundry doesn't validate chat speakers server-side, so a
 *  determined user could still craft a message from the console. The permission setting
 *  gates the UI, not the protocol.) */
ALC.aliasBlockedFor = (name) => {
  if (game.user?.isGM) return false;
  const nm = (name ?? "").toLowerCase().trim();
  if (["gamemaster", "game master", "gm", "dm", "dungeon master"].includes(nm)) return true;
  return game.users.some(u => u.id !== game.user.id && (u.name ?? "").toLowerCase().trim() === nm);
};

/** Speaker for an alias: attach the same-named actor when one exists (portrait + sheet link). */
ALC.aliasSpeaker = (name) => {
  const lc = name.toLowerCase();
  const actor = game.actors.getName(name) ?? game.actors.find(a => a.name.toLowerCase() === lc) ?? null;
  return { actor: actor?.id ?? null, token: null, scene: null, alias: name };
};

ALC.sendAs = async (name, message) => {
  const styles = CONST.CHAT_MESSAGE_STYLES ?? CONST.CHAT_MESSAGE_TYPES ?? {};
  await ChatMessage.create({
    content: message,
    speaker: ALC.aliasSpeaker(name),
    style: styles.IC ?? styles.OTHER ?? 0
  });
};

/** Small "Speaking as …" banner above the chat box while sticky mode is on. */
ALC.updateAsIndicator = () => {
  document.querySelectorAll(".alc-as-indicator").forEach(el => el.remove());
  if (!ALC._speakAs) return;
  for (const input of document.querySelectorAll("textarea#chat-message, #chat-message")) {
    const tag = document.createElement("div");
    tag.className = "alc-as-indicator";
    tag.innerHTML = `<i class="fa-solid fa-masks-theater"></i> Speaking as <b></b> — <code>/as</code> to stop`;
    tag.querySelector("b").textContent = ALC._speakAs;
    input.parentElement?.insertBefore(tag, input);
  }
};

/** Detect a "/as …" command and return the text AFTER "/as" (or null if not an /as command).
 *  v13's ProseMirror chat input hands processMessage HTML ("<p>/as …</p>") rather than raw
 *  text (verified live 2026-07-09), so strip tags first — the same thing Foundry's own
 *  command parser does before it classifies "/as" as invalid. */
ALC.matchAs = (message) => {
  const plain = String(message ?? "").replace(/<[^>]*>/g, "").trim();
  const m = plain.match(/^\/as(?=\s|$)(.*)$/is);
  return m ? m[1] : null;
};

/** Shared handler for a "/as …" invocation. Returns false (consume the message). */
ALC.handleAs = (rest) => {
  if (!ALC.asAllowed()) {
    ui.notifications.warn("Asset Library: you don't have permission to use /as (ask your GM).");
    return false;
  }
  const p = ALC.parseAs(rest);
  if (p.mode !== "clear" && ALC.aliasBlockedFor(p.name)) {
    ui.notifications.warn(`Asset Library: you can't speak as "${p.name}" — that name belongs to the GM or another player.`);
    return false;
  }
  if (p.mode === "clear") {
    ALC._speakAs = null;
    ALC.updateAsIndicator();
    ui.notifications.info("Asset Library: speaking as yourself again.");
  } else if (p.mode === "sticky") {
    ALC._speakAs = p.name;
    ALC.updateAsIndicator();
    ui.notifications.info(`Asset Library: now speaking as "${p.name}" — /as alone to stop.`);
  } else {
    // Fire-and-report: handleAs must return false synchronously to consume the input,
    // so surface a send failure instead of letting it vanish as an unhandled rejection.
    ALC.sendAs(p.name, p.message).catch(e => {
      console.error(`${ALC.ID} | /as send failed:`, e);
      ui.notifications.error("Asset Library: couldn't send that /as message (see console).");
    });
  }
  return false;
};

/** Register the /as command with Chat Commander (autocomplete). Safe to call more than
 *  once — Chat Commander replaces a same-named command. Returns true on success. */
ALC.registerAsWithChatCommander = () => {
  const cc = game.chatCommands;
  if (!cc?.register) return false;
  try {
    cc.register({
      name: "/as",
      module: ALC.ID,
      description: `Speak as a name: /as "Name" message (once) · /as Name (until /as alone)`,
      icon: "<i class='fa-solid fa-masks-theater'></i>",
      requiredRole: "NONE", // permission is our own asPermission setting, checked in the handler
      // Modern Chat Commander contract (verified against _chatcommands source): handler is
      // callback(chat, parameters, messageData); `parameters` is the text after "/as".
      // Returning a content-less object ({}) marks the command handled and suppresses the
      // echoed "/as …" line, with no deprecation warning.
      callback: (chat, parameters) => { ALC.handleAs(parameters ?? ""); return {}; }
    });
    return true;
  } catch (e) { console.warn(`${ALC.ID} | /as Chat Commander registration failed:`, e); return false; }
};

Hooks.once("setup", () => {
  // The bundled /as is now ALWAYS active (gated only by the asEnabled setting), rather
  // than standing down whenever the Cautious Gamemaster's Pack is merely installed —
  // that deference left worlds with no working /as at all (CGMP's didn't register on
  // v14). CGMP is noted for context; disable this via the "Enable the /as command"
  // setting if you specifically want CGMP's version instead.
  if (ALC.cgmpActive()) console.log(`${ALC.ID} | CGMP present; bundled /as still active (toggle in settings to defer).`);

  // Sticky voice: rewrite the speaker of PLAIN messages (never commands/rolls/whispers).
  Hooks.on("chatMessage", (log, message, chatData) => {
    if (!game.settings.get(ALC.ID, "asEnabled")) return true;
    if (!ALC._speakAs || message.startsWith("/")) return true;
    // Re-check permission AND the reserved-name guard on every send: the GM may have
    // revoked access or the roster changed since the sticky voice was set.
    if (!ALC.asAllowed() || ALC.aliasBlockedFor(ALC._speakAs)) {
      ALC._speakAs = null; ALC.updateAsIndicator(); return true;
    }
    foundry.utils.mergeObject(chatData, { speaker: ALC.aliasSpeaker(ALC._speakAs) });
    return true;
  });

  // Foundry re-renders the chat form on popout / sidebar-tab switches, wiping the
  // injected "Speaking as…" banner while sticky mode is still active. Re-insert it on
  // every chat render so the cue never silently disappears out from under the user.
  Hooks.on("renderChatLog", () => ALC.updateAsIndicator());

  const hasChatCommander = game.modules.get("_chatcommands")?.active;

  // ALWAYS register a raw chatMessage handler as the reliable base — this is what
  // actually makes /as work regardless of Chat Commander's presence/timing. It no-ops
  // for non-/as messages and when the command is disabled.
  Hooks.on("chatMessage", (log, message) => {
    if (!game.settings.get(ALC.ID, "asEnabled")) return true;
    // Fallback for any path that reaches the chatMessage hook (the processMessage wrapper
    // is the primary handler). matchAs strips HTML so it works on both raw and <p>-wrapped
    // messages; returning handleAs()=false consumes it so it never hits core as invalid.
    const rest = ALC.matchAs(message);
    if (rest === null) return true;
    return ALC.handleAs(rest);
  });

  // If Chat Commander is present, ALSO register the command with it for autocomplete —
  // both via its ready hook (normal case) and immediately if it already fired.
  if (hasChatCommander) {
    Hooks.on("chatCommandsReady", () => ALC.registerAsWithChatCommander());
    if (game.chatCommands) ALC.registerAsWithChatCommander();
  }
});

/** THE reliable /as handler. Foundry v13's ProseMirror chat input parses an unknown
 *  slash-command as "invalid" and THROWS inside ChatLog#processMessage BEFORE the
 *  chatMessage hook fires (verified live 2026-07-09: parse("/as x") => ["invalid", …],
 *  yet Hooks.call("chatMessage", …, "/as") returns false — the hook would consume it but
 *  never runs on the typed path). So the ONLY way to handle a typed /as is to intercept
 *  processMessage itself, on whichever class in ui.chat's prototype chain owns it
 *  (dnd5e's ChatLog5e, or core ChatLog). Patched once at ready; idempotent. */
Hooks.once("ready", () => {
  const chat = ui.chat;
  if (!chat) return;
  let proto = Object.getPrototypeOf(chat);
  while (proto && !Object.prototype.hasOwnProperty.call(proto, "processMessage")) {
    proto = Object.getPrototypeOf(proto);
  }
  if (!proto || proto._alcAsPatched) return;
  const original = proto.processMessage;
  proto.processMessage = function (message, ...rest) {
    try {
      if (game.settings.get(ALC.ID, "asEnabled")) {
        const m = ALC.matchAs(message);
        if (m) { ALC.handleAs(m); return; } // handled → skip core so it never throws "invalid"
      }
    } catch (e) { console.warn(`${ALC.ID} | /as intercept failed:`, e); }
    return original.call(this, message, ...rest);
  };
  proto._alcAsPatched = true;
  console.log(`${ALC.ID} | /as handler installed on ${proto.constructor?.name}#processMessage.`);
});

/* ── What's-New popup (once per version, per user) ─────────────────────────── */

const ALC_CHANGELOG_HTML = `
<div style="max-height:400px;overflow-y:auto;padding-right:6px;">
  <h2 style="margin-top:0;">Asset Library (Claude)</h2>
  <p><em>Browse your image folders and drag them straight onto the scene as
  actorless tokens — Roll20-style map population.</em></p>

  <h3>v1.4.1 — July 9, 2026</h3>
  <ul>
    <li><b>/as now actually works when you type it.</b> Foundry v13's chat input rejects
        an unknown slash-command ("/as is not a valid chat message command") before any
        module hook can catch it, so the command is now handled at a deeper level — and it
        no longer stands aside just because the Cautious Gamemaster's Pack is installed.
        Toggle it off in settings if you want another module's /as instead.</li>
  </ul>

  <h3>v1.4.0 — July 8, 2026</h3>
  <ul>
    <li><b>/as chat command, built in:</b> speak as any name — <code>/as "Name" message</code>
        for one message, or <code>/as Name</code> to stay in that voice until <code>/as</code>
        alone. If an actor with that name exists its portrait shows in chat. Who may use it
        is a module setting (default: GM only). Steps aside automatically when the Cautious
        Gamemaster's Pack provides /as.</li>
    <li><b>Add folders through Windows Explorer:</b> Configure Folders now opens your
        computer's own folder picker. Folders inside Foundry's Data directory are added
        directly. Folders <i>outside</i> Data can be <b>Imported</b> in one click — the
        images are copied into Foundry automatically, no commands to run — or <b>Linked</b>
        via a one-time junction command for a live, no-copy connection. The old Foundry
        picker remains as a fallback button.</li>
  </ul>

  <h3>v1.3.0 — July 5, 2026</h3>
  <ul>
    <li><b>Fixes:</b> folder paths containing commas work now (the list is stored as
        JSON); removing a folder while the panel is open no longer keeps showing it;
        and the Configure Folders window behaves when closed early or opened twice.</li>
  </ul>

  <h3>v1.2.0 — July 4, 2026</h3>
  <ul>
    <li><b>Folder picker in settings:</b> module settings now has a
        <b>Configure Folders</b> button — add folders by browsing to them
        (no more typing comma-separated paths), remove any with ×, and an
        open library panel refreshes instantly.</li>
  </ul>

  <h3>v1.1.1 — July 2, 2026</h3>
  <ul>
    <li>Compatibility fix: windows raised by older modules (Foundry Taskbar)
        no longer throw "bringToTop is not a function" on modern (V2) windows.</li>
  </ul>

  <h3>v1.1.0 — July 2, 2026</h3>
  <ul>
    <li><b>Chat portraits:</b> messages now show the speaking token's image —
        token speakers, actor portraits, and <code>/as</code> messages sent while
        a token is selected. Toggle in module settings.</li>
    <li>This What's-New popup.</li>
  </ul>

  <h3>v1.0.0 — July 2, 2026</h3>
  <ul>
    <li><b>Asset browser panel</b>: root folder picker, subfolder chips,
        breadcrumbs, filename filter, lazy-loading preview thumbnails. Opens from
        the token toolbar button, Ctrl+Shift+A, or <code>AssetLibrary.open()</code>.</li>
    <li><b>Drag &amp; drop tokens with NO actor</b>: any image dropped on the
        scene lands as a one-square token named after the file — movable,
        selectable, and it speaks in chat under its own name. No actor clutter
        (a shared blank pawn exists only as an automatic fallback).</li>
    <li>Folders outside Foundry's data directory work via junctions/symlinks.</li>
  </ul>

  <p style="font-size:0.85em;opacity:0.8;"><b>Setup:</b> module settings →
  <b>Configure Folders</b> — click Add Folder and browse to any folder under your
  Foundry Data directory (add as many as you like; remove any with ×).</p>
</div>`;

Hooks.once("ready", () => {
  try {
    const mod = game.modules.get(ALC.ID);
    const seen = game.settings.get(ALC.ID, "changelogSeen");
    if (seen === mod.version) return;
    foundry.applications.api.DialogV2.prompt({
      window: { title: `Asset Library (Claude) — What's New (v${mod.version})` },
      content: ALC_CHANGELOG_HTML,
      ok: { label: "Got it!" },
      position: { width: 520 },
      rejectClose: false
    });
    game.settings.set(ALC.ID, "changelogSeen", mod.version);
  } catch (e) { console.warn(`${ALC.ID} | changelog popup failed:`, e); }
});

globalThis.AssetLibrary = {
  open: () => AssetLibraryApp.open(),
  configureFolders: () => {
    // Reuse an already-open folder manager instead of stacking a second window with the
    // same id (both would answer the config dialog's `id`, breaking querySelector).
    const open = [...(foundry.applications?.instances?.values?.() ?? [])]
      .find(a => a instanceof AssetFolderConfig && a.rendered);
    if (open) return open.bringToFront?.() ?? open;
    return new AssetFolderConfig().render(true);
  },
  ALC
};

export { ALC };

