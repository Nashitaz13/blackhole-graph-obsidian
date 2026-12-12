import { countLabel, t, number, locale, zoomLabel } from "./i18n";
import { searchKey } from "./vaultAnalyzer";
import { getFrontMatterInfo, normalizePath, ItemView, Notice, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import { BlackholeSettings, PALETTE, StarNode, VaultGraphData } from "./types";

import { excerpt, renderDashboard } from "./dashboard";
import { GalaxyScene } from "./galaxyScene";
import { sectorLabel, sectorColor } from "./sectors";

export const BLACKHOLE_GALAXY_VIEW_TYPE = "blackhole-galaxy-view";

export class BlackholeGalaxyView extends ItemView {
  private getSettings: () => BlackholeSettings;
  private getGraphData: () => VaultGraphData | null;
  private onOpenNativeGraph: () => void;
  private onToggleOrphans: () => void;
  private onToggleReducedMotion: () => void;

  private canvasEl!: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null = null;
  private resizeObserver: ResizeObserver | null = null;

  private rafId: number | null = null;
  private needsDraw = true;
  private scene: GalaxyScene | null = null;
  private previousVisit = 0;
  private summaryEl!: HTMLDetailsElement;
  private pauseBtn!: HTMLButtonElement;
  private paused = false;
  private pulseEnd = 0;
  private motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  private motionSettings!: BlackholeSettings;

  private syncMotion(): void {
    const s = this.getSettings();
    this.motionSettings = this.motionQuery.matches ? { ...s, reducedMotion: true } : s;
    this.contentEl.toggleClass("ig-still", this.motionSettings.reducedMotion);
  }
  private yawSpeed = 0;
  private pitchSpeed = 0;
  private lastDrag = 0;
  private lastFrame = 0;
  private elapsed = 0;
  private idleUntil = 0;
  private homeBtn!: HTMLButtonElement;
  private dashboardEl!: HTMLElement;
  private tipEl!: HTMLElement;
  private revealedSector = "";
  private fadeTimer = 0;
  private data: VaultGraphData | null = null;
  private contextEl!: HTMLElement;
  private resultsEl!: HTMLElement;
  private motionBtn!: HTMLButtonElement;
  private orphansBtn!: HTMLButtonElement;

  private width = 800;
  private height = 600;
  private dpr = 1;

  private zoom = 1;

  // Interaction state
  private hoveredIdx: number | null = null;
  private selectedIdx: number | null = null;
  private isPanning = false;
  private dragMoved = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private lastClickTime = 0;
  private lastClickIdx: number | null = null;

  // Filtering
  private searchQuery = "";
  private activeCategory = "ALL";
  private visibleMask: boolean[] = [];

  // HUD elements
  private hudRootEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private statsEl!: HTMLElement;
  private zoomReadoutEl: HTMLElement | null = null;
  private inspectorEl!: HTMLElement;
  private filterBarEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;

  constructor(
    leaf: WorkspaceLeaf,
    getSettings: () => BlackholeSettings,
    getGraphData: () => VaultGraphData | null,
    private recordVisit: () => number,
    onOpenNativeGraph: () => void,
    onToggleOrphans: () => void,
    onToggleReducedMotion: () => void,
    private clearExclusions: () => void
  ) {
    super(leaf);
    this.getSettings = getSettings;
    this.getGraphData = getGraphData;
    this.onOpenNativeGraph = onOpenNativeGraph;
    this.onToggleOrphans = onToggleOrphans;
    this.onToggleReducedMotion = onToggleReducedMotion;
  }

  public getViewType(): string {
    return BLACKHOLE_GALAXY_VIEW_TYPE;
  }

  public getDisplayText(): string {
    return t("brand");
  }

  public getIcon(): string {
    return "aperture";
  }

  public async onOpen(): Promise<void> {
    this.previousVisit = this.recordVisit();
    this.syncMotion();
    const onMotion = () => this.refreshSettings();
    this.motionQuery.addEventListener("change", onMotion);
    this.register(() => this.motionQuery.removeEventListener("change", onMotion));
    const container = this.contentEl;
    container.empty();
    container.addClass("blackhole-galaxy-container");

    this.canvasEl = container.createEl("canvas", {
      cls: "blackhole-galaxy-canvas", attr: { tabindex: "0", "aria-label": t("graph") }
    });
    this.canvasEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.activeCategory !== "ALL") {
        e.stopPropagation();
        this.openSector("ALL");
      }
    });
    this.ctx = this.canvasEl.getContext("2d");

    this.hudRootEl = container.createDiv({ cls: "blackhole-galaxy-hud" });
    this.statusEl = container.createDiv({ cls: "ig-status", attr: { role: "status" } });
    this.statusEl.hidden = true;
    this.buildHud();

    this.bindCanvasEvents();
    this.resizeObserver = new ResizeObserver(entries => this.handleResize(entries[0]?.contentRect));
    this.resizeObserver.observe(container);

    this.handleResize();
    this.refreshData();
    this.ensureLoop();
  }

  public async onClose(): Promise<void> {
    window.clearTimeout(this.fadeTimer);
    this.pulseEnd = 0;
    this.ctx = null;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.contentEl.empty();
    this.contentEl.removeClass("blackhole-galaxy-container", "ig-still", "ig-compact", "ig-home-open", "ig-previewing", "ig-interacting");
  }

  private buildHud(): void {
    const s = this.getSettings();
    this.hudRootEl.toggleClass("is-hidden-hud", !s.showHud);

    const brand = this.hudRootEl.createDiv({ cls: "ig-panel ig-brand" });
    this.contextEl = brand.createDiv({ cls: "ig-context" });
    // Top-right compact command strip (sectors collapsed by default to keep sky open)
    const topRight = this.hudRootEl.createDiv({ cls: "ig-panel ig-controls is-collapsed" });
    const searchWrap = topRight.createDiv({ cls: "ig-search-row" });
    this.searchInputEl = searchWrap.createEl("input", {
      cls: "ig-search-input",
      attr: { type: "search", placeholder: t("search"), "aria-label": t("search"), spellcheck: "false" }
    });
    this.searchInputEl.addEventListener("input", () => {
      this.cancelCorePulse();
      this.searchQuery = searchKey(this.searchInputEl.value.trim());
      this.applyFilter();
      this.idleUntil = performance.now() + 4000;
      this.renderSearchResults();
      this.renderInspector();
      this.renderStats();
      this.requestFrame();
    });
    this.searchInputEl.addEventListener("keydown", (e) => {
      const first = this.resultsEl.querySelector<HTMLButtonElement>("button");
      if (e.key === "ArrowDown" && first) {
        e.preventDefault();
        first.focus();
      } else if (e.key === "Enter" && first) {
        first.click();
      } else if (e.key === "Escape") {
        e.stopPropagation();
        this.clearSearch();
      }
    });

    const btnRow = searchWrap.createDiv({ cls: "ig-btn-group" });
    this.orphansBtn = btnRow.createEl("button", { cls: "ig-btn", text: t("orphans") });
    this.orphansBtn.addEventListener("click", () => this.onToggleOrphans());
    this.motionBtn = btnRow.createEl("button", { cls: "ig-btn", text: t("motion") });
    this.motionBtn.addEventListener("click", () => this.onToggleReducedMotion());
    this.updateToggleButtons();

    const nativeBtn = btnRow.createEl("button", { cls: "ig-btn is-gold", text: t("native") });
    nativeBtn.addEventListener("click", () => this.onOpenNativeGraph());

    const collapseBtn = btnRow.createEl("button", {
      cls: "ig-btn ig-sector-toggle", text: t("sectors") + " ▾", attr: { "aria-expanded": "false" }
    });
    collapseBtn.addEventListener("click", () => {
      const collapsed = topRight.classList.toggle("is-collapsed");
      collapseBtn.setText(collapsed ? t("sectors") + " ▾" : t("sectors") + " ▴");
      collapseBtn.setAttribute("aria-expanded", String(!collapsed));
    });

    this.filterBarEl = topRight.createDiv({ cls: "ig-filter-pills" });
    this.resultsEl = topRight.createDiv({ cls: "ig-results", attr: { "aria-label": t("matches") } });
    this.resultsEl.hidden = true;
    this.resultsEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.clearSearch();
        this.searchInputEl.focus();
      }
    });

    this.summaryEl = this.hudRootEl.createEl("details", { cls: "ig-summary" });
    this.summaryEl.open = true;
    this.buildCameraBar();
    this.hudRootEl.addEventListener("pointerdown", () => this.cancelCorePulse());
    this.homeBtn = this.hudRootEl.createEl("button", {
      cls: "ig-home-btn", text: t("dashboard"), attr: { "aria-expanded": "false", "aria-haspopup": "dialog" }
    });
    this.homeBtn.addEventListener("click", () => this.toggleDashboard());
    this.tipEl = this.hudRootEl.createDiv({ cls: "ig-sector-tip", attr: { role: "tooltip" } });
    this.tipEl.hidden = true;
    this.dashboardEl = this.hudRootEl.createDiv({ cls: "ig-overlay", attr: { role: "dialog", "aria-label": t("dashboard") } });
    this.dashboardEl.hidden = true;
    this.dashboardEl.addEventListener("click", e => {
      if (e.target === this.dashboardEl) this.closeDashboard();
    });
    this.registerDomEvent(this.contentEl, "keydown", e => {
      if (e.key === "Escape") this.cancelCorePulse();
      if (e.key === "Escape" && (!this.dashboardEl.hidden || this.selectedIdx !== null)) {
        e.stopPropagation();
        e.preventDefault();
        if (!this.dashboardEl.hidden) this.closeDashboard();
        else this.closePreview();
      } else if (e.key === "Tab" && !this.dashboardEl.hidden) {
        const items = this.dashboardEl.querySelectorAll<HTMLElement>("button, input");
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && e.target === first || !e.shiftKey && e.target === last) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    }, true);

    // Bottom-left single-line telemetry bar
    this.statsEl = this.hudRootEl.createDiv({ cls: "ig-panel ig-stats" });

    // Bottom-right target inspector
    this.inspectorEl = this.hudRootEl.createDiv({ cls: "ig-panel ig-inspector" });
    this.renderInspector();
    this.updateContext();
  }

  private buildCameraBar(): void {
    const bar = this.hudRootEl.createDiv({ cls: "ig-camera", attr: { role: "group", "aria-label": t("camera") } });
    const button = (icon: string, title: string, action: () => void) => {
      const btn = bar.createEl("button", { attr: { title, "aria-label": title } });
      setIcon(btn, icon);
      btn.addEventListener("click", action);
      return btn;
    };
    button("minus", t("zoomOut"), () => this.zoomGalaxy(1 / 1.2));
    button("plus", t("zoomIn"), () => this.zoomGalaxy(1.2));
    button("rotate-ccw", t("reset"), () => {
      this.goHome();
    });
    this.pauseBtn = button("pause", t("pause"), () => {
      this.paused = !this.paused;
      this.yawSpeed = this.pitchSpeed = this.idleUntil = 0;
      this.updateToggleButtons();
      this.requestFrame();
    });
    this.pauseBtn.empty();
    this.pauseBtn.addClass("ig-playback");
    this.pauseBtn.createSpan({ cls: "ig-pause-shape" });
    this.pauseBtn.createSpan({ cls: "ig-play-shape" });
    this.updateToggleButtons();
    const doc = this.contentEl.ownerDocument;
    const full = button("maximize", t("fullscreen"), () => {
      const task = doc.fullscreenElement === this.contentEl ? doc.exitFullscreen() : this.contentEl.requestFullscreen();
      task.catch(() => new Notice(t("unavailable")));
    });
    full.hidden = !doc.fullscreenEnabled;
    this.registerDomEvent(doc, "fullscreenchange", () => {
      const active = doc.fullscreenElement === this.contentEl;
      setIcon(full, active ? "minimize" : "maximize");
      full.title = active ? t("exitFullscreen") : t("fullscreen");
      full.setAttribute("aria-label", full.title);
    });
  }

  private addSearch(parent: HTMLElement): HTMLInputElement {
    const wrap = parent.createDiv({ cls: "ig-find" });
    const input = wrap.createEl("input", {
      attr: { type: "search", placeholder: t("search"), "aria-label": t("search") }
    });
    const results = wrap.createDiv({ cls: "ig-results" });
    results.hidden = true;
    input.addEventListener("input", () => {
      const q = searchKey(input.value.trim());
      results.hidden = !q;
      results.empty();
      if (!q) return;
      this.fillResults(results, q);
    });
    input.addEventListener("keydown", e => {
      const first = results.querySelector("button");
      if (e.key === "ArrowDown" && first) {
        e.preventDefault();
        first.focus();
      } else if (e.key === "Enter") first?.click();
    });
    return input;
  }

  private cancelCorePulse(): void {
    this.pulseEnd = 0;
    this.scene?.cancelPulse();
  }

  private showCoreNote(): void {
    const core = this.data?.nodes[this.data.homeIndex];
    if (core) this.openStarNote(core, true);
  }

  private openCore(): void {
    if (!this.scene) return;
    if (this.motionSettings.reducedMotion) {
      this.showCoreNote();
      return;
    }
    const now = performance.now();
    this.pulseEnd = now + 400;
    this.scene.pulseCore(now);
    this.requestFrame();
  }

  private closeDashboard(row?: HTMLElement): void {
    if (this.dashboardEl.hidden) return;
    const panel = this.dashboardEl.firstElementChild as HTMLElement;
    if (row) {
      const bounds = panel.getBoundingClientRect(), origin = row.getBoundingClientRect();
      panel.style.transformOrigin = (origin.left + origin.width / 2 - bounds.left) + "px " +
        (origin.top + origin.height / 2 - bounds.top) + "px";
    } else this.scene?.settle(performance.now());
    this.dashboardEl.inert = true;
    this.dashboardEl.hidden = true;
    this.homeBtn.setAttribute("aria-expanded", "false");
    this.contentEl.removeClass("ig-home-open");
    this.homeBtn.focus({ preventScroll: true });
    this.requestFrame();
  }

  private toggleDashboard(): void {
    if (!this.dashboardEl.hidden) {
      this.closeDashboard();
      return;
    }
    if (!this.data || !this.scene) return;
    this.goHome();
    this.contentEl.addClass("ig-home-open");
    this.homeBtn.setAttribute("aria-expanded", "true");
    this.dashboardEl.empty();
    this.dashboardEl.inert = false;
    this.dashboardEl.hidden = false;
    const panel = this.dashboardEl.createDiv({ cls: "ig-dashboard" });
    const header = panel.createDiv({ cls: "ig-panel-head" });
    header.createEl("h2", { text: t("dashboard") });
    header.createEl("small", { text: new Date().toLocaleDateString(locale, { dateStyle: "long" }) });
    this.closeControl(header, () => this.closeDashboard());
    const input = this.addSearch(panel);
    renderDashboard(panel, this.data, n => this.selectNote(n),
      (name, row) => this.flySector(name, row), this.previousVisit);
    input.focus({ preventScroll: true });
  }

  private closeControl(parent: HTMLElement, action: () => void): void {
    const button = parent.createEl("button", { cls: "ig-close", attr: { "aria-label": t("close"), title: t("close") + " (Esc)" } });
    setIcon(button, "x");
    button.addEventListener("click", action);
  }

  private showPreview(node: StarNode, switching: boolean): void {
    const drawer = this.inspectorEl;
    drawer.querySelector(".ig-outgoing")?.remove();
    const previous = drawer.lastElementChild as HTMLElement | null;
    if (switching && previous) {
      previous.inert = true;
      previous.addClass("ig-outgoing");
      previous.addEventListener("transitionend", e => {
        if (e.target === previous && e.propertyName === "opacity") previous.remove();
      });
    } else drawer.empty();
    const panel = drawer.createDiv({ cls: switching ? "ig-preview-body ig-switch" : "ig-preview-body" });
    const data = this.data!;
    const idx = this.selectedIdx!;
    const header = panel.createDiv({ cls: "ig-panel-head" });
    this.addSearch(header);
    this.closeControl(header, () => this.closePreview());
    panel.createEl("h2", { text: node.title });
    panel.createDiv({ cls: "ig-path", text: node.path, attr: { title: node.path } });
    panel.createEl("small", { text: t("updated", new Date(node.mtime).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })) });
    if (node.tags.length) panel.createDiv({ cls: "ig-tags", text: node.tags.map(tag => "#" + tag).join("  ") });
    const open = panel.createEl("button", { cls: "ig-open-note", text: t("open") });
    open.addEventListener("click", () => this.openStarNote(node, true));
    const summary = panel.createEl("p", { cls: "ig-excerpt", text: t("reading") });
    const file = this.app.vault.getAbstractFileByPath(node.path);
    if (file instanceof TFile) {
      void this.app.vault.cachedRead(file).then(text => {
        if (summary.isConnected) summary.setText(excerpt(text, getFrontMatterInfo?.(text).contentStart));
      }).catch(() => summary.setText(t("readError")));
    } else summary.setText(t("noFile"));
    const outgoing = data.outgoing[idx].map(i => data.nodes[i]);
    const incoming = data.incoming[idx].map(i => data.nodes[i]);
    for (const [title, notes] of [[t("outgoing"), outgoing], [t("incoming"), incoming]] as const) {
      panel.createEl("h3", { text: title + " · " + number(notes.length) });
      if (!notes.length) panel.createEl("small", { text: t("noLinks") });
      for (const note of notes) {
        const button = panel.createEl("button", { cls: "ig-linked", text: note.title, attr: { title: note.path } });
        button.addEventListener("click", () => this.selectNote(note));
      }
    }
    if (!switching) {
      for (let i = 0; i < panel.children.length; i++) {
        (panel.children[i] as HTMLElement).style.setProperty("--ig-delay", Math.min(i * 20, 210) + "ms");
      }
    }
  }

  private closePreview(): void {
    this.yawSpeed = this.pitchSpeed = 0;
    const now = performance.now();
    this.idleUntil = now + 4750;
    this.scene?.leaveNote(this.zoom, now);
    this.canvasEl.focus({ preventScroll: true });
    this.selectedIdx = this.lastClickIdx = null;
    this.applyFilter();
    this.renderInspector();
    this.renderStats();
    this.requestFrame();
  }

  private goHome(): void {
    this.clearSearch();
    this.openSector("ALL");
  }

  private flySector(name: string, row?: HTMLElement): void {
    this.closeDashboard(row);
    this.goHome();
    this.revealedSector = name;
    this.applyFilter();
    this.renderStats();
    this.flyTo(name, row && !this.motionSettings.reducedMotion ? 200 : 0);
    this.canvasEl.focus({ preventScroll: true });
  }

  private showSectorTip(x: number, y: number): boolean {
    const sector = this.scene?.sectorAt(x, y);
    const el = this.tipEl;
    el.hidden = !sector;
    if (!sector) return false;
    if (el.textContent !== sector.tip) el.setText(sector.tip);
    el.style.left = Math.max(8, Math.min(x + 12, this.width - el.offsetWidth - 8)) + "px";
    el.style.top = (y > 52 ? y - 43 : y + 15) + "px";
    return true;
  }

  private renderSummary(): void {
    const el = this.summaryEl;
    el.empty();
    const now = new Date();
    const hour = now.getHours();
    const greeting = hour < 12 ? t("morning") : hour < 18 ? t("afternoon") : t("evening");
    el.createEl("summary", { text: greeting });
    const core = this.data?.nodes[this.data.homeIndex];
    if (core) {
      const label = t("openCore", core.title);
      el.createEl("button", { cls: "ig-core", text: label, attr: { title: label } })
        .addEventListener("click", () => this.openStarNote(core, true));
    }
    const count = this.data?.nodes.filter(n => n.mtime > this.previousVisit).length ?? 0;
    el.createDiv({ cls: "ig-since", text: this.previousVisit
      ? t("since", count) : t("first") });
  }

  private updateToggleButtons(): void {
    const s = this.motionSettings;
    if (this.motionBtn) this.motionBtn.disabled = this.motionQuery.matches;
    if (this.pauseBtn) {
      const disabled = !s.autoRotate || s.performanceMode || s.reducedMotion || s.animationIntensity <= 0.01;
      this.pauseBtn.disabled = disabled;
      this.pauseBtn.toggleClass("ig-show-play", this.paused || disabled);
      this.pauseBtn.title = disabled ? t("rotationOff") : this.paused ? t("resume") : t("pause");
      this.pauseBtn.setAttribute("aria-label", this.pauseBtn.title);
    }
    for (const [button, enabled] of [[this.orphansBtn, s.showOrphans], [this.motionBtn, !s.reducedMotion]] as const) {
      if (!button) continue;
      button.setAttribute("aria-pressed", String(enabled));
      button.toggleClass("is-active", enabled);
    }
  }

  public refreshSettings(): void {
    if (!this.ctx) return;
    this.syncMotion();
    const s = this.motionSettings;
    this.updateToggleButtons();
    if (!s.showHud && this.dashboardEl) this.closeDashboard();
    if (this.hudRootEl) {
      this.hudRootEl.toggleClass("is-hidden-hud", !s.showHud);
    }
    if (this.canvasEl) this.handleResize();
    this.applyFilter();
    this.updateFilterPills();
    this.renderStats();
    this.requestFrame();
  }

  public refreshData(): void {
    const source = this.getGraphData();
    if (!source || !this.ctx) return;
    const selectedPath = this.selectedIdx === null ? undefined : this.data?.nodes[this.selectedIdx]?.path;
    this.data = { ...source, nodes: source.nodes.map((n) => ({ ...n })) };
    const data = this.data;
    this.selectedIdx = selectedPath ? data.nodeIndexByPath.get(selectedPath) ?? null : null;
    this.hoveredIdx = this.lastClickIdx = null;
    if (this.activeCategory !== "ALL" && !data.categoryCounts.has(this.activeCategory)) this.activeCategory = "ALL";

    this.cancelCorePulse();
    const reopenDashboard = !this.dashboardEl.hidden;
    if (reopenDashboard) this.closeDashboard();

    const prior = this.scene;
    this.scene = new GalaxyScene(data);
    if (prior) {
      this.scene.copyCamera(prior);
    }
    this.applyFilter();
    this.renderSummary();
    this.updateFilterPills();
    this.renderSearchResults();
    this.updateContext();
    this.renderStats();
    this.renderInspector();
    if (reopenDashboard) this.toggleDashboard();
    this.requestFrame();
  }

  private updateFilterPills(): void {
    const data = this.data;
    if (!this.filterBarEl || !data) return;
    this.filterBarEl.empty();

    const cats = ["ALL", ...data.categoryCounts.keys()];
    for (const cat of cats) {
      const count = cat === "ALL" ? data.nodes.length : data.categoryCounts.get(cat) ?? 0;
      if (cat !== "ALL" && count === 0) continue;
      const pill = this.filterBarEl.createEl("button", {
        cls: `ig-pill ${this.activeCategory === cat ? "is-active" : ""}`
      });
      if (cat !== "ALL") {
        const dot = pill.createSpan({ cls: "ig-pill-dot" });
        dot.style.backgroundColor = !this.getSettings().colorBySector
          ? PALETTE.starlightWhite : sectorColor(cat);
      }
      pill.createSpan({ text: sectorLabel(cat) + " (" + number(count) + ")" });
      pill.setAttribute("aria-pressed", String(this.activeCategory === cat));
      pill.addEventListener("click", () => {
        this.openSector(cat);
      });
    }
  }

  private openSector(category: string): void {
    this.activeCategory = category;
    this.revealedSector = "";
    this.selectedIdx = this.hoveredIdx = this.lastClickIdx = null;
    this.applyFilter();
    this.flyTo(null);
    this.updateFilterPills();
    this.updateContext();
    this.renderStats();
    this.renderInspector();
    this.requestFrame();
  }

  private updateContext(): void {
    this.contextEl.empty();
    this.contextEl.hidden = this.activeCategory === "ALL";
    if (this.contextEl.hidden) return;
    const back = this.contextEl.createEl("button", { cls: "ig-back", text: t("allSectors") });
    back.addEventListener("click", () => {
      this.openSector("ALL");
      this.canvasEl.focus();
    });
    this.contextEl.createSpan({ text: " / " + sectorLabel(this.activeCategory) });
  }

  private matchesSearch(node: StarNode, q = this.searchQuery): boolean {
    if (!q) return true;
    if (q.startsWith("#")) return node.tags.some((tag) => tag.includes(q.slice(1)));
    return node.searchKey.includes(q);
  }

  private renderSearchResults(): void {
    if (!this.resultsEl) return;
    this.resultsEl.empty();
    this.resultsEl.hidden = !this.searchQuery || !this.data;
    if (!this.data || this.resultsEl.hidden) return;
    this.fillResults(this.resultsEl, this.searchQuery);
  }

  private fillResults(results: HTMLElement, query: string): void {
    if (!this.data) return;
    const matches = this.data.nodes.filter(node => this.matchesSearch(node, query));
    matches.sort((a, b) => Number(searchKey(b.title).startsWith(query)) -
      Number(searchKey(a.title).startsWith(query)) || b.degree - a.degree);

    const top = matches.slice(0, 8);
    for (const note of top) {
      const button = results.createEl("button", { cls: "ig-result", attr: { title: note.path } });
      button.createSpan({ cls: "ig-result-title", text: note.title });
      const duplicate = top.some(other => other !== note && other.title === note.title);
      const folder = note.path.slice(0, note.path.lastIndexOf("/") + 1);
      button.createSpan({ cls: "ig-result-sector", text: duplicate && folder ? folder : sectorLabel(note.category) });
      button.addEventListener("click", () => this.selectNote(note));
    }
    if (!matches.length) {
      results.createDiv({ cls: "ig-search-status", text: t("none"), attr: { role: "status" } });
      results.createEl("button", { cls: "ig-result", text: t("clearSearch") }).addEventListener("click", () => {
        const input = results.parentElement?.querySelector("input");
        if (!input) return;
        input.value = "";
        input.dispatchEvent(new Event("input"));
        input.focus();
      });
    } else if (matches.length > 8) results.createDiv({ cls: "ig-search-status", text: t("results", matches.length) });
  }

  private clearSearch(): void {
    this.searchQuery = this.searchInputEl.value = "";
    this.applyFilter();
    this.renderSearchResults();
    this.renderStats();
    this.requestFrame();
  }

  private selectNote(node: StarNode): void {
    this.closeDashboard();
    this.clearSearch();
    if (this.activeCategory !== "ALL") this.openSector("ALL");
    const idx = this.data?.nodeIndexByPath.get(node.path);
    if (idx === undefined || !this.data) return;
    this.selectedIdx = idx;
    this.hoveredIdx = null;
    this.applyFilter();
    this.renderStats();
    this.flyTo(idx);
    this.renderInspector();
    this.inspectorEl.lastElementChild?.querySelector<HTMLButtonElement>(".ig-open-note")?.focus({ preventScroll: true });
    this.requestFrame();
  }

  private applyFilter(): void {
    const data = this.data;
    if (!data) return;
    const showAll = this.getSettings().showOrphans || !data.edges.length;
    this.visibleMask = data.nodes.map((n, i) =>
      (showAll || n.degree > 0 || i === data.homeIndex || !!this.searchQuery || n.category === this.revealedSector ||
        i === this.selectedIdx) &&
      (this.activeCategory === "ALL" || n.category === this.activeCategory) &&
      this.matchesSearch(n)
    );
    this.scene?.updateLabels(this.visibleMask, performance.now(), this.motionSettings.reducedMotion);
    this.tipEl.hidden = true;
    if (this.selectedIdx !== null && !this.visibleMask[this.selectedIdx]) this.selectedIdx = null;
    if (this.hoveredIdx !== null && !this.visibleMask[this.hoveredIdx]) this.hoveredIdx = null;
  }

  private renderStatus(count: number): void {
    const el = this.statusEl, data = this.data!;
    el.empty();
    el.hidden = false;
    const action = (label: string, fn: () => void) =>
      el.createEl("button", { text: label }).addEventListener("click", fn);
    if (!data.totalVaultMarkdown) {
      el.setText(t("empty"));
      const create = el.createEl("button", { text: t("create") });
      create.addEventListener("click", async () => {
        create.disabled = true;
        try {
          const parent = this.app.fileManager.getNewFileParent("");
          const file = await this.app.vault.create(normalizePath(parent.path + "/" + t("untitled") + ".md"), "");
          if (this.ctx) await this.app.workspace.getLeaf("tab").openFile(file);
        } catch {
          if (this.ctx) new Notice(t("createError"));
        } finally {
          create.disabled = false;
        }
      });
    } else if (!data.nodes.length) {
      el.setText(t("excluded"));
      action(t("resetExclusions"), this.clearExclusions);
    } else if (!count) {
      el.setText(t(this.searchQuery ? "none" : "hidden"));
      if (!this.searchQuery && !this.getSettings().showOrphans) action(t("showOrphans"), this.onToggleOrphans);
      action(t("clear"), () => this.goHome());
    } else if (!data.edges.length && this.selectedIdx === null && !this.searchQuery) {
      el.setText(t(data.nodes.length === 1 ? "single" : "isolated"));
      const core = data.nodes[data.homeIndex];
      if (core && this.visibleMask[data.homeIndex]) action(t("openCore", core.title), () => this.openStarNote(core, true));
      else action(t("clear"), () => this.goHome());
    } else el.hidden = true;
  }

  private renderStats(): void {
    const data = this.data;
    if (!this.statsEl || !data) return;
    this.statsEl.empty();
    const count = this.visibleMask.filter(Boolean).length;
    this.renderStatus(count);
    const stats = [countLabel(count, "note")];
    if (data.nodes.length > 5000 && count > 2000) stats.push(t("shown", 2000));
    const excluded = data.totalVaultMarkdown - data.nodes.length;
    if (excluded) stats.push(t("excludedCount", excluded));
    this.statsEl.createSpan({ cls: "ig-telem-line", text: stats.join(" · ") + " · " });
    this.zoomReadoutEl = this.statsEl.createSpan({ cls: "ig-telem-zoom", text: zoomLabel(this.zoom) + "×" });
  }

  private updateZoomTelemetry(): void {
    if (this.zoomReadoutEl) {
      const text = zoomLabel(this.zoom) + "×";
      if (this.zoomReadoutEl.textContent !== text) this.zoomReadoutEl.setText(text);
    }
  }

  private renderInspector(): void {
    const data = this.data;
    if (!this.inspectorEl) return;
    this.contentEl.toggleClass("ig-previewing", !!this.scene && this.selectedIdx !== null);
    if (!data || this.selectedIdx === null || !data.nodes[this.selectedIdx]) {
      if (this.inspectorEl.contains(this.contentEl.ownerDocument.activeElement)) this.canvasEl.focus({ preventScroll: true });
      this.inspectorEl.inert = true;
      this.inspectorEl.setAttribute("aria-hidden", "true");
      this.inspectorEl.hidden = true;
      return;
    }

    const node = data.nodes[this.selectedIdx];
    const switching = !this.inspectorEl.hidden && this.inspectorEl.dataset.path !== node.path;
    this.inspectorEl.dataset.path = node.path;
    this.inspectorEl.inert = false;
    this.inspectorEl.removeAttribute("aria-hidden");
    this.inspectorEl.hidden = false;

    this.showPreview(node, switching);
  }

  private openStarNote(node: StarNode, newLeaf: boolean): void {
    const file = this.app.vault.getAbstractFileByPath(node.path);
    if (file instanceof TFile) {
      void this.app.workspace.getLeaf(newLeaf ? "tab" : false)
        .openFile(file).catch(() => new Notice(t("noFile")));
    } else new Notice(t("noFile"));
  }

  private handleResize(bounds?: DOMRectReadOnly): void {
    if (!this.ctx) return;
    const rect = bounds ?? this.contentEl.getBoundingClientRect();
    const s = this.motionSettings;
    const limit = s.performanceMode ? 1 : !s.reducedMotion ? 1.25 : 2;
    this.dpr = Math.min(this.contentEl.ownerDocument.defaultView?.devicePixelRatio || 1, limit);
    this.hoveredIdx = null;
    this.tipEl.hidden = true;
    this.canvasEl.style.cursor = "";
    const compact = rect.width < 900 || rect.height < 510;
    if (compact !== this.contentEl.hasClass("ig-compact")) {
      this.contentEl.toggleClass("ig-compact", compact);
      this.summaryEl.open = !compact;
    }
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    this.canvasEl.width = Math.floor(this.width * this.dpr);
    this.canvasEl.height = Math.floor(this.height * this.dpr);
    this.requestFrame();
  }

  private bindCanvasEvents(): void {
    this.canvasEl.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      const rect = this.canvasEl.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this.lastPointerX = sx;
      this.lastPointerY = sy;
      this.dragMoved = false;

      this.isPanning = true;
      this.tipEl.hidden = true;
      this.interact();
      this.lastDrag = performance.now();
      this.hoveredIdx = null;
      this.canvasEl.style.cursor = "grabbing";
      this.canvasEl.setPointerCapture(e.pointerId);
      this.requestFrame();
    });

    this.canvasEl.addEventListener("pointermove", (e) => {
      if (!e.isPrimary) return;
      const rect = this.canvasEl.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const dx = sx - this.lastPointerX;
      const dy = sy - this.lastPointerY;
      if (this.isPanning) {
        if (!this.dragMoved && Math.hypot(dx, dy) < 3) return;
        this.dragMoved = true;
        this.lastClickIdx = null;
        if (this.scene) {
          this.scene.cameraMoved();
          const now = performance.now();
          const dt = Math.max(8, now - this.lastDrag);
          const scale = Math.PI / Math.max(240, this.width * 0.64);
          this.rotate(dx * scale, -dy * scale);
          this.yawSpeed = Math.max(-0.004, Math.min(0.004, dx * scale / dt));
          this.pitchSpeed = Math.max(-0.003, Math.min(0.003, -dy * scale / dt));
          this.lastDrag = now;
        }
      } else {
        const flying = this.scene?.flying || this.pulseEnd > 0;
        const label = !!this.scene && !flying && this.showSectorTip(sx, sy);
        const hit = flying || label ? null : this.scene?.pick(sx, sy, this.visibleMask) ?? null;
        if (this.scene && !flying && (hit !== this.hoveredIdx || label)) this.interact();
        this.hoveredIdx = hit;
        this.canvasEl.style.cursor = label || hit !== null ? "pointer" : "grab";
      }
      this.lastPointerX = sx;
      this.lastPointerY = sy;
      this.requestFrame();
    });

    this.canvasEl.addEventListener("pointerup", (e) => {
      if (!e.isPrimary) return;
      const rect = this.canvasEl.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (!this.isPanning) return;
      if (!this.dragMoved) {
        const sector = this.scene?.sectorAt(sx, sy);
        if (sector) {
          this.finishDrag();
          this.flySector(sector.name);
          return;
        }
        const hit = this.scene?.pick(sx, sy, this.visibleMask) ?? null;
        if (hit !== null) {
          const data = this.data;
          const now = performance.now();
          if (this.scene && hit === data?.homeIndex && !e.ctrlKey && !e.metaKey) {
            this.finishDrag();
            this.openCore();
            return;
          }
          const isDbl = this.lastClickIdx === hit && now - this.lastClickTime < 380;
          this.lastClickTime = now;
          this.lastClickIdx = hit;
          if (this.scene && data) this.selectNote(data.nodes[hit]);
          if ((e.ctrlKey || e.metaKey || isDbl) && data?.nodes[hit]) {
            this.openStarNote(data.nodes[hit], e.ctrlKey || e.metaKey);
          }
        } else {
          this.lastClickIdx = null;
          if (this.scene && this.selectedIdx !== null) this.closePreview();
          else {
            this.selectedIdx = null;
            this.renderInspector();
          }
        }
      }
      this.finishDrag();
    });

    this.canvasEl.addEventListener("pointercancel", (e) => {
      if (e.isPrimary) this.finishDrag();
    });
    this.canvasEl.addEventListener("lostpointercapture", (e) => {
      if (e.isPrimary && this.isPanning) this.finishDrag();
    });
    this.canvasEl.addEventListener("pointerleave", () => {
      this.tipEl.hidden = true;
      if (this.hoveredIdx !== null) this.idleUntil = performance.now() + 4000;
      this.hoveredIdx = null;
      if (!this.isPanning) this.canvasEl.style.cursor = "";
      this.requestFrame();
    });

    this.canvasEl.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoomGalaxy(Math.exp(-e.deltaY * 0.0011));
      },
      { passive: false }
    );
  }

  private interact(): void {
    if (!this.scene) return;
    this.cancelCorePulse();
    this.scene.interrupt();
    this.yawSpeed = this.pitchSpeed = 0;
    this.idleUntil = performance.now() + 4000;
    this.contentEl.addClass("ig-interacting");
    window.clearTimeout(this.fadeTimer);
    this.fadeTimer = window.setTimeout(() => this.contentEl.removeClass("ig-interacting"), 1100);
  }

  private finishDrag(): void {
    this.isPanning = false;
    this.canvasEl.style.cursor = "";
    this.idleUntil = performance.now() + 4000;
    if (performance.now() - this.lastDrag > 85 || this.motionSettings.reducedMotion) {
      this.yawSpeed = this.pitchSpeed = 0;
    }
    this.requestFrame();
  }

  private zoomGalaxy(factor: number): void {
    this.interact();
    this.scene?.cameraMoved();
    this.tipEl.hidden = true;
    this.hoveredIdx = null;
    this.canvasEl.style.cursor = "";
    this.zoom = Math.max(0.35, Math.min(8, this.zoom * factor));
    this.updateZoomTelemetry();
    this.requestFrame();
  }

  private rotate(yaw: number, pitch: number): void {
    if (!this.scene) return;
    this.scene.yaw += yaw;
    this.scene.pitch = Math.min(1.54, Math.max(-1.54, this.scene.pitch + pitch));
  }

  private flyTo(target: number | string | null, delay = 0): void {
    if (!this.scene) return;
    this.hoveredIdx = null;
    this.tipEl.hidden = true;
    this.canvasEl.style.cursor = "";
    this.yawSpeed = this.pitchSpeed = 0;
    const now = performance.now();
    this.idleUntil = now + 4950;
    this.pulseEnd = 0;
    this.scene.flyTo(target, this.zoom, now + delay, this.width, this.height,
      typeof target === "number" ? this.data?.neighbors[target] : undefined, this.motionSettings.reducedMotion);
    this.requestFrame();
  }

  private advanceCamera(now: number, dt: number, s: BlackholeSettings): void {
    const scene = this.scene;
    if (!scene || this.isPanning) return;
    if (scene.flying) {
      this.zoom = scene.advanceFlight(now, s.reducedMotion);
      this.updateZoomTelemetry();
      this.needsDraw = true;
    } else if (s.reducedMotion) {
      this.yawSpeed = this.pitchSpeed = 0;
    } else if (this.yawSpeed || this.pitchSpeed) {
      this.rotate(this.yawSpeed * dt, this.pitchSpeed * dt);
      const decay = Math.exp(-dt / 205);
      this.yawSpeed *= decay;
      this.pitchSpeed *= decay;
      if (Math.abs(this.yawSpeed) + Math.abs(this.pitchSpeed) < 0.00001) this.yawSpeed = this.pitchSpeed = 0;
      this.needsDraw = true;
    } else if (s.autoRotate && !s.performanceMode && !this.paused && this.tipEl.hidden && now > this.idleUntil && this.hoveredIdx === null && this.selectedIdx === null && s.animationIntensity > 0.01) {
      this.rotate(dt * 0.000038 * s.animationIntensity, 0);
      this.needsDraw = true;
    }
  }

  private requestFrame(): void {
    this.needsDraw = true;
    this.ensureLoop();
  }

  public handleVisibilityChange(): void {
    this.ensureLoop();
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private ensureLoop(): void {
    if (!this.ctx || this.contentEl.ownerDocument.hidden || this.width <= 1 || this.height <= 1) {
      this.stopLoop();
      return;
    }
    if (this.rafId !== null) return;

    const tick = (nowMs: number) => {
      this.rafId = null;
      if (!this.ctx || this.contentEl.ownerDocument.hidden || !this.containerEl.isConnected) return;

      const s = this.motionSettings;
      if (this.pulseEnd && nowMs >= this.pulseEnd) {
        this.pulseEnd = 0;
        this.showCoreNote();
        return;
      }
      const dt = Math.min(48, nowMs - this.lastFrame);
      this.lastFrame = nowMs;
      const covered = this.dashboardEl && !this.dashboardEl.hidden;
      const animated = !covered && !s.reducedMotion && s.animationIntensity > 0.01 &&
        !s.performanceMode;
      if (this.scene && !covered) {
        this.advanceCamera(nowMs, dt, s);
        if (animated) this.elapsed += dt * 0.001 * s.animationIntensity;
      }

      if (this.needsDraw || animated || this.scene?.animating || this.pulseEnd) {
        this.draw(nowMs * 0.001);
        this.needsDraw = false;
      }

      if (animated || this.scene?.animating || this.pulseEnd || (!covered && !this.isPanning && (this.scene?.flying || this.yawSpeed || this.pitchSpeed))) {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private draw(tSec: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const s = this.motionSettings;
    const w = this.width;
    const h = this.height;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    if (this.scene) {
      this.scene.draw(ctx, w, h, this.zoom, this.elapsed, s, this.visibleMask,
        this.hoveredIdx, this.selectedIdx, tSec * 1000);
    } else {
      ctx.fillStyle = "#c2c4c8";
      ctx.textAlign = "center";
      ctx.fillText(t("loading"), w / 2, h / 2);
    }
    ctx.restore();
  }
}
