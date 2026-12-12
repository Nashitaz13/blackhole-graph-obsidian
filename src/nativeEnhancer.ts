import { countLabel, t } from "./i18n";
import { App, WorkspaceLeaf } from "obsidian";
import { backdropUrl } from "./cosmicAssets";
import { BlackholeSettings, VaultGraphData } from "./types";

interface LeafAttachment {
  leaf: WorkspaceLeaf;
  container: HTMLElement;
  backdropEl: HTMLElement;
  imgEl: HTMLImageElement;
  starCanvas: HTMLCanvasElement;
  hudEl: HTMLElement;
  resizeObserver: ResizeObserver;
  rafId: number | null;
  stars: Array<{ x: number; y: number; r: number; a: number; speed: number; phase: number }>;
}

export class NativeGraphEnhancer {
  private app: App;
  private getSettings: () => BlackholeSettings;
  private getGraphData: () => VaultGraphData | null;
  private onOpenGalaxy: () => void;
  private onToggleReducedMotion: () => void;
  private attachments = new Map<WorkspaceLeaf, LeafAttachment>();

  constructor(
    app: App,
    getSettings: () => BlackholeSettings,
    getGraphData: () => VaultGraphData | null,
    onOpenGalaxy: () => void,
    onToggleReducedMotion: () => void
  ) {
    this.app = app;
    this.getSettings = getSettings;
    this.getGraphData = getGraphData;
    this.onOpenGalaxy = onOpenGalaxy;
    this.onToggleReducedMotion = onToggleReducedMotion;
  }

  public syncAllLeaves(): void {
    const settings = this.getSettings();
    if (!settings.enabled) {
      this.destroyAll();
      return;
    }

    const activeGraphLeaves = new Set<WorkspaceLeaf>();
    this.app.workspace.iterateAllLeaves((leaf) => {
      const type = leaf.view.getViewType();
      if (type === "graph" || type === "localgraph") {
        activeGraphLeaves.add(leaf);
        this.attachOrUpdate(leaf);
      }
    });

    for (const [leaf] of this.attachments) {
      if (!activeGraphLeaves.has(leaf)) {
        this.detach(leaf);
      }
    }
  }

  private attachOrUpdate(leaf: WorkspaceLeaf): void {
    const existing = this.attachments.get(leaf);
    const viewContent = leaf.view.containerEl.querySelector<HTMLElement>(".view-content");
    if (existing && viewContent === existing.container && existing.backdropEl.isConnected) {
      this.applyVisualSettings(existing);
      this.renderHudContent(existing);
      this.ensureAnimationState(existing);
      return;
    }

    if (existing) this.detach(leaf);
    if (!viewContent?.isConnected) return;
    viewContent.addClass("blackhole-graph");
    const backdropEl = viewContent.createDiv({ cls: "blackhole-native-backdrop" });
    viewContent.prepend(backdropEl);
    const imgEl = backdropEl.createEl("img", { cls: "blackhole-native-bg-image", attr: { alt: "", draggable: "false" } });
    imgEl.onerror = () => {
      imgEl.onerror = null;
      imgEl.addClass("is-unavailable");
    };
    imgEl.src = backdropUrl();
    backdropEl.createDiv({ cls: "blackhole-native-lensing-halo" });
    const starCanvas = backdropEl.createEl("canvas", { cls: "blackhole-native-starfield" });
    backdropEl.createDiv({ cls: "blackhole-native-vignette" });
    const hudEl = viewContent.createDiv({ cls: "blackhole-native-hud" });

    const stars = this.createStars(140);
    const att: LeafAttachment = {
      leaf,
      container: viewContent,
      backdropEl,
      imgEl,
      starCanvas,
      hudEl,
      resizeObserver: new ResizeObserver(() => this.resizeCanvas(att)),
      rafId: null,
      stars
    };

    att.resizeObserver.observe(viewContent);
    this.attachments.set(leaf, att);

    this.resizeCanvas(att);
    this.applyVisualSettings(att);
    this.renderHudContent(att);
    this.ensureAnimationState(att);
  }

  private createStars(count: number) {
    const list: LeafAttachment["stars"] = [];
    for (let i = 0; i < count; i++) {
      list.push({
        x: Math.random(),
        y: Math.random(),
        r: Math.random() < 0.14 ? 1.55 : Math.random() < 0.45 ? 1.05 : 0.65,
        a: 0.18 + Math.random() * 0.65,
        speed: 0.4 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2
      });
    }
    return list;
  }

  private resizeCanvas(att: LeafAttachment): void {
    const rect = att.container.getBoundingClientRect();
    const dpr = Math.min(att.container.ownerDocument.defaultView?.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (att.starCanvas.width !== w || att.starCanvas.height !== h) {
      att.starCanvas.width = w;
      att.starCanvas.height = h;
      this.drawStarFrame(att, performance.now() * 0.001);
    }
  }

  private applyVisualSettings(att: LeafAttachment): void {
    const s = this.getSettings();
    const style = att.backdropEl.style;
    style.setProperty("--blackhole-bg-pos-x", s.backgroundOffsetX + "%");
    style.setProperty("--blackhole-bg-pos-y", s.backgroundOffsetY + "%");
    style.setProperty("--blackhole-bg-opacity", String(s.backgroundOpacity));
    style.setProperty("--blackhole-bg-filter", `brightness(${s.backgroundBrightness}) blur(${s.backgroundBlur}px)`);
    style.setProperty("--blackhole-bg-scale", String(s.backgroundScale));
    att.imgEl.hidden = s.backgroundMode === "deep-field";
    att.backdropEl.toggleClass("is-reduced-motion", s.reducedMotion || s.performanceMode || s.animationIntensity <= 0.01);
  }

  private renderHudContent(att: LeafAttachment): void {
    const s = this.getSettings();
    const hud = att.hudEl;
    hud.hidden = !s.showHud;
    if (!s.showHud) return;
    const data = this.getGraphData();
    const file = this.app.workspace.getActiveFile();
    const index = file && data?.nodeIndexByPath.get(file.path);
    const active = index == null ? null : data?.nodes[index];
    hud.empty();
    const brand = hud.createDiv({ cls: "blackhole-hud-header" }).createDiv({ cls: "blackhole-hud-brand" });
    brand.createSpan({ cls: "blackhole-hud-title", text: t("brand") });
    brand.createSpan({ cls: "blackhole-hud-sub", text: t(att.leaf.view.getViewType() === "localgraph" ? "localGraph" : "stats") });
    hud.createDiv({ cls: "blackhole-hud-telemetry", text: data ? [
      countLabel(data.nodes.length, "note"), countLabel(data.edges.length, "link"), countLabel(data.clusterCount, "cluster")
    ].join(" · ") : t("loading") });
    const row = hud.createDiv({ cls: "blackhole-hud-active" });
    row.createSpan({ cls: "blackhole-hud-note-name", text: active?.title ?? t("inactive") });
    if (active) row.createSpan({ cls: "blackhole-hud-note-bl", text: countLabel(active.backlinks, "backlink") });
    const actions = hud.createDiv({ cls: "blackhole-hud-actions" });
    const galaxy = actions.createEl("button", { cls: "blackhole-hud-btn is-primary", text: t("galaxy"), attr: { title: t("openGalaxy") } });
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const motion = actions.createEl("button", { cls: "blackhole-hud-btn", text: t(reduced || s.reducedMotion ? "motionOff" : "motionOn"),
      attr: { title: t("toggleMotion") } });
    motion.disabled = reduced;
    galaxy.addEventListener("click", e => { e.stopPropagation(); this.onOpenGalaxy(); });
    motion.addEventListener("click", e => { e.stopPropagation(); this.onToggleReducedMotion(); });
  }

  private drawStarFrame(att: LeafAttachment, tSec: number): void {
    const ctx = att.starCanvas.getContext("2d");
    if (!ctx) return;
    const w = att.starCanvas.width;
    const h = att.starCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const s = this.getSettings();
    const brightness = s.starBrightness;
    const anim = s.reducedMotion || s.performanceMode ? 0 : s.animationIntensity;
    const count = s.performanceMode ? Math.min(70, att.stars.length) : att.stars.length;

    for (let i = 0; i < count; i++) {
      const st = att.stars[i];
      const twinkle = anim > 0 ? 0.65 + 0.35 * Math.sin(tSec * st.speed * anim + st.phase) : 0.9;
      const alpha = Math.min(0.95, st.a * twinkle * brightness);
      const px = st.x * w;
      const py = st.y * h;
      ctx.fillStyle = i % 7 === 0 ? `rgba(232, 185, 120, ${alpha})` : `rgba(232, 238, 245, ${alpha})`;
      ctx.beginPath();
      ctx.arc(px, py, st.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private ensureAnimationState(att: LeafAttachment): void {
    const s = this.getSettings();
    const shouldAnimate =
      s.enabled &&
      !s.reducedMotion && !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
      !s.performanceMode &&
      s.animationIntensity > 0.01 &&
      !att.container.ownerDocument.hidden &&
      att.container.offsetParent !== null;

    if (!shouldAnimate) {
      if (att.rafId !== null) {
        cancelAnimationFrame(att.rafId);
        att.rafId = null;
      }
      this.drawStarFrame(att, 0);
      return;
    }

    if (att.rafId !== null) return;
    let lastDraw = 0;
    const tick = (now: number) => {
      if (!this.attachments.has(att.leaf)) {
        att.rafId = null;
        return;
      }
      const cur = this.getSettings();
      if (!cur.enabled || cur.reducedMotion || cur.performanceMode || att.container.ownerDocument.hidden || att.container.offsetParent === null) {
        att.rafId = null;
        return;
      }
      if (now - lastDraw >= 40) {
        this.drawStarFrame(att, now * 0.001);
        lastDraw = now;
      }
      att.rafId = requestAnimationFrame(tick);
    };
    att.rafId = requestAnimationFrame(tick);
  }

  public handleVisibilityChange(): void {
    for (const att of this.attachments.values()) {
      this.ensureAnimationState(att);
    }
  }

  private detach(leaf: WorkspaceLeaf): void {
    const att = this.attachments.get(leaf);
    if (!att) return;
    if (att.rafId !== null) {
      cancelAnimationFrame(att.rafId);
    }
    att.resizeObserver.disconnect();
    att.container.removeClass("blackhole-graph");
    att.imgEl.onerror = null;
    att.backdropEl.remove();
    att.hudEl.remove();
    this.attachments.delete(leaf);
  }

  public destroyAll(): void {
    for (const leaf of Array.from(this.attachments.keys())) {
      this.detach(leaf);
    }
  }
}
