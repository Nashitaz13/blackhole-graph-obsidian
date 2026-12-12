import { Notice, Plugin } from "obsidian";
import { BLACKHOLE_GALAXY_VIEW_TYPE, BlackholeGalaxyView } from "./galaxyView";
import { NativeGraphEnhancer } from "./nativeEnhancer";
import { BlackholeSettingTab } from "./settingsTab";
import { DEFAULT_SETTINGS, BlackholeSettings, VaultGraphData } from "./types";
import { buildVaultGraphData } from "./vaultAnalyzer";
import { t } from "./i18n";

export default class BlackholeGraphPlugin extends Plugin {
  settings: BlackholeSettings = { ...DEFAULT_SETTINGS };
  private lastOpened = 0;
  private graphData: VaultGraphData | null = null;
  private nativeEnhancer!: NativeGraphEnhancer;
  private refreshTimer: number | null = null;
  private stopped = false;
  private ready = false;
  private revision = 0;
  private building = false;
  private dirty = true;

  async onload(): Promise<void> {
    await this.loadSettings();
    if (this.stopped) return;
    const open = () => void this.openView(BLACKHOLE_GALAXY_VIEW_TYPE);
    const motion = () => {
      this.settings.reducedMotion = !this.settings.reducedMotion;
      void this.saveSettings();
    };
    this.nativeEnhancer = new NativeGraphEnhancer(this.app, () => this.settings, () => this.graphData, open, motion);
    this.registerView(BLACKHOLE_GALAXY_VIEW_TYPE, leaf => new BlackholeGalaxyView(
      leaf, () => this.settings, () => this.graphData, () => this.recordVisit(),
      () => void this.openView("graph"), () => {
        this.settings.showOrphans = !this.settings.showOrphans;
        void this.saveSettings();
      }, motion, () => {
        this.settings.excludedFolders = [];
        this.settings.hideAssetMermaidNotes = false;
        void this.saveSettings(true);
      }
    ));
    this.addRibbonIcon("aperture", t("openGalaxy"), open);
    this.addCommand({ id: "open-galaxy-view", name: t("openGalaxy"), callback: open });
    this.addCommand({ id: "toggle-graph-effects", name: t("toggleEffects"), callback: () => {
      this.settings.enabled = !this.settings.enabled;
      void this.saveSettings();
    } });
    this.addCommand({ id: "toggle-reduced-motion", name: t("toggleMotion"), callback: motion });
    this.addSettingTab(new BlackholeSettingTab(this.app, this));

    const { workspace, vault, metadataCache } = this.app;
    this.registerEvent(workspace.on("layout-change", () => void this.syncViews()));
    this.registerEvent(workspace.on("active-leaf-change", () => void this.syncViews()));
    this.registerEvent(vault.on("rename", (file, oldPath) => {
      const { homePath } = this.settings;
      if (homePath === oldPath || homePath.startsWith(oldPath + "/")) {
        this.settings.homePath = file.path + homePath.slice(oldPath.length);
        void this.saveSettings(true);
      } else this.scheduleGraphRefresh();
    }));
    this.registerEvent(metadataCache.on("resolved", () => this.scheduleGraphRefresh()));
    this.registerEvent(metadataCache.on("changed", () => this.scheduleGraphRefresh()));
    this.registerEvent(vault.on("create", () => this.scheduleGraphRefresh()));
    this.registerEvent(vault.on("delete", () => this.scheduleGraphRefresh()));
    this.registerDomEvent(document, "visibilitychange", () => {
      this.nativeEnhancer.handleVisibilityChange();
      this.forEachGalaxyView(view => view.handleVisibilityChange());
    });
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => this.nativeEnhancer.syncAllLeaves();
    media.addEventListener("change", update);
    this.register(() => media.removeEventListener("change", update));
    workspace.onLayoutReady(() => {
      if (this.stopped) return;
      this.ready = true;
      this.scheduleGraphRefresh();
    });
  }

  onunload(): void {
    this.stopped = true;
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.nativeEnhancer?.destroyAll();
  }

  private scheduleGraphRefresh(): void {
    if (this.stopped) return;
    this.dirty = true;
    this.revision++;
    if (!this.ready) return;
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      void this.syncViews();
    }, 350);
  }

  private async syncViews(): Promise<void> {
    if (this.stopped || !this.ready) return;
    const { workspace } = this.app;
    const needsData = workspace.getLeavesOfType(BLACKHOLE_GALAXY_VIEW_TYPE).length ||
      (this.settings.enabled && this.settings.showHud &&
        (workspace.getLeavesOfType("graph").length || workspace.getLeavesOfType("localgraph").length));
    if (needsData && this.dirty && !this.building && this.refreshTimer === null) {
      this.building = true;
      const revision = this.revision;
      try {
        const data = await buildVaultGraphData(this.app, { ...this.settings });
        if (this.stopped || revision !== this.revision) return;
        this.graphData = data;
        this.dirty = false;
        this.forEachGalaxyView(view => view.refreshData());
      } finally {
        this.building = false;
        if (!this.stopped && revision !== this.revision && this.refreshTimer === null) this.scheduleGraphRefresh();
      }
    }
    if (!this.stopped) this.nativeEnhancer.syncAllLeaves();
  }

  private forEachGalaxyView(fn: (view: BlackholeGalaxyView) => void): void {
    for (const leaf of this.app.workspace.getLeavesOfType(BLACKHOLE_GALAXY_VIEW_TYPE)) {
      if (leaf.view instanceof BlackholeGalaxyView) fn(leaf.view);
    }
  }

  private async openView(type: string): Promise<void> {
    const { workspace } = this.app;
    try {
      let leaf = workspace.getLeavesOfType(type)[0];
      if (!leaf) {
        leaf = workspace.getLeaf("tab");
        await leaf.setViewState({ type, active: true });
        if (this.stopped) return;
      }
      await workspace.revealLeaf(leaf);
      if (this.stopped) return;
      if (type === "graph" && leaf.view.getViewType() !== type) new Notice(t("graphError"));
      void this.syncViews();
    } catch {
      if (!this.stopped) new Notice(t(type === "graph" ? "graphError" : "openError"));
    }
  }

  async loadSettings(): Promise<void> {
    const data = await this.loadData();
    if (this.stopped || !data || typeof data !== "object") return;
    const { lastOpened } = data;
    if (Number.isFinite(lastOpened) && lastOpened > 0 && lastOpened <= Date.now()) this.lastOpened = lastOpened;
    for (const [key, initial] of Object.entries(DEFAULT_SETTINGS)) {
      const value = data[key];
      if (typeof value !== typeof initial || typeof initial === "object") continue;
      if (typeof value === "number" && (!Number.isFinite(value) || value < 0)) continue;
      if (key === "backgroundMode" && !["svg", "deep-field"].includes(value)) continue;
      if (key === "sectorMode" && !["folder", "tag"].includes(value)) continue;
      if (key === "dailySource" && !["auto", "custom", "off"].includes(value)) continue;
      Object.assign(this.settings, { [key]: value });
    }
    if (Array.isArray(data.excludedFolders)) {
      this.settings.excludedFolders = data.excludedFolders.filter((v: unknown) => typeof v === "string" && v);
    }
  }

  private recordVisit(): number {
    const previous = this.lastOpened;
    this.lastOpened = Date.now();
    void this.persistData();
    return previous;
  }

  private async persistData(): Promise<void> {
    try {
      await this.saveData({ ...this.settings, lastOpened: this.lastOpened });
    } catch {
      if (!this.stopped) new Notice(t("saveError"));
    }
  }

  async saveSettings(rebuildData = false): Promise<void> {
    await this.persistData();
    if (this.stopped) return;
    if (rebuildData) {
      this.revision++;
      this.dirty = true;
    }
    await this.syncViews();
    if (this.stopped) return;
    this.forEachGalaxyView(view => view.refreshSettings());
  }
}
