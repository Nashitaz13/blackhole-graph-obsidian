# Blackhole

Explore your Markdown notes as a galaxy. Find a note by title, path, sector or tag, read a short preview, and follow its links without leaving the map.

**Desktop beta 0.1.0** · Obsidian 1.5.7 or later · [Releases](https://github.com/Nashitaz13/blackhole-graph-obsidian/releases) · [MIT](LICENSE)

![Galaxy with eight sectors around a black hole](docs/overview.png)

## Install

Use a test vault for the beta. Both installation methods require a published release with all three files. A source ZIP does not contain the built plugin.

**BRAT** — Install and enable BRAT from Community plugins. In BRAT settings, add a beta plugin and enter `Nashitaz13/blackhole-graph-obsidian`. Choose the release, install it and enable **Blackhole** in Community plugins.

**Manual** — Download `main.js`, `manifest.json` and `styles.css` from the same [release](https://github.com/Nashitaz13/blackhole-graph-obsidian/releases). Copy just those files into `<configDir>/plugins/blackhole/` in your vault. The default configuration directory is `.obsidian`. Reload Obsidian and enable **Blackhole** in Community plugins. No CSS snippet or image pack is needed.

## Explore

- Run **Blackhole → Open galaxy view** from the command palette or use the ribbon icon. Drag to rotate, scroll to zoom, and use the camera controls to reset, pause rotation or go fullscreen.
- Open **Sectors** to filter the map. Search for text or a `#tag`. Press Enter to select the first result. Selecting a note opens its preview, outgoing links and backlinks. Click a linked note to move to it, or **Open note** to open it in a new tab. Escape closes the panel.
- Click the glowing core or **Open core note** to open the central note. **Dashboard** opens activity, sector counts, recent edits, highly connected notes and available daily notes. Select a row to return to that part of the map.
- **Toggle graph view effects** adds or removes an optional backdrop and controls on Obsidian’s Graph and Local Graph. These effects require the Graph view core plugin. Galaxy works independently.

![A fictional garden note with a preview and incoming and outgoing links](docs/note-selected.png)

![Dashboard with recent edits, sectors and daily notes](docs/dashboard.png)

These images show the desktop plugin rendered with a simulated Obsidian interface and a fictional vault.

## Settings

| Setting | What it does |
| --- | --- |
| Core note | Pick a Markdown file. Blackhole follows renames. Automatic prefers a note with `type: moc` or `#moc`, then the most connected note. You can add an optional case-insensitive title regex. |
| Group notes by | Top-level folder by default, with Root for loose files. Tag mode uses the first segment of the first tag and falls back to the folder. The eight largest sectors keep their names. Other collects the rest. |
| Show orphan notes | Show notes with no resolved links. Search and the dashboard include them even when hidden. When all notes are unlinked, the map includes them automatically. |
| Excluded folders | Omit selected folders and their descendants from the index. No folders are excluded by default. An independent switch hides only files ending in `-mermaid.md`. Both options leave the files intact. |
| Daily notes | Automatic checks Daily Notes options, its configuration file and then Periodic Notes. Custom accepts a folder and Moment date format such as `YYYY-MM-DD`. Dates must match exactly. Off or no matching dates hides the section. |
| Background and stars | Choose the built-in SVG or a deep field for Graph view. Galaxy draws its own core. Adjust brightness, size and links, or enable sector colors. Optional Graph colors support simple `path:"Folder"`, `file:"Title"`, `tag:#topic` and `#topic` queries with sector coloring enabled. |

The interface follows Obsidian’s language, with Vietnamese and an English fallback.

## Motion and performance

**Toggle reduced motion** stops automatic movement and skips camera flights. Blackhole also respects the system preference for reduced motion. You can still drag the graph. Performance mode limits resolution, glow and background links and stops auto-rotation.

The shared index is built when a view needs it. Above 5,000 indexed notes, Galaxy draws up to 2,000 note markers and 3,000 background links, prioritizing the core, focus and nearby connections. Search and dashboard counts still use the full index. The map count reflects the current filters.

Counts cover Markdown files after exclusions. Repeated links in one direction count once per note pair. Reciprocal links count twice. Self-links, unresolved links and attachments are omitted. Clusters count connected groups with at least one link.

## Privacy and removal

Blackhole processes note metadata and links locally. It reads the selected note for its preview and can read local Daily Notes, Periodic Notes and Graph settings. It stores plugin settings, including chosen relative paths, and the last time you opened Galaxy in `data.json`. In an empty vault, **Create a note** creates a blank Markdown file only when you click it. Blackhole makes no network requests and sends no telemetry. Hiding a note on the map is a display preference. Exclusions apply to Blackhole’s index and do not change Obsidian’s own graph.

Disable Blackhole to remove the effects. Uninstall it from Community plugins to remove the plugin and its local settings. Your notes remain in place.

## Development

Use Node.js 24. Run `npm ci`, `npm run typecheck`, `npm test` and `npm run build`. The build writes `main.js`. For development, `npm run dev` watches the source.

The [release workflow](https://github.com/Nashitaz13/blackhole-graph-obsidian/blob/main/.github/workflows/release.yml) checks a numeric version tag such as `0.1.0` against the manifest and package, runs checks, and creates a draft with the three installation files. Review and publish the draft before sharing it with testers.

## Credits and license

The procedural SVG and canvas visuals are inspired by black-hole imagery. Copyright © 2026 Ngọc Thái. Released under the [MIT License](LICENSE).
