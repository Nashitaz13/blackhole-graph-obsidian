import { countLabel, t as message } from "./i18n";
import { sectorLabel } from "./sectors";
import { BlackholeSettings, PALETTE, VaultGraphData } from "./types";

export function drawIndices(data: VaultGraphData, mask: boolean[], focus: number | null): number[] {
  const picked = new Set<number>();
  const add = (i: number) => { if (mask[i] && picked.size < 2000) picked.add(i); };
  add(data.homeIndex);
  if (focus !== null) {
    add(focus);
    for (const i of data.neighbors[focus]) add(i);
  }
  for (let i = 0; i < mask.length && picked.size < 2000; i++) {
    if (data.nodes[i].isMoc || data.nodes[i].tier === "hub") add(i);
  }
  for (let i = 0; i < mask.length && picked.size < 2000; i++) add(i);
  return [...picked];
}

const TAU = Math.PI * 2;
const focal = 2.9;
const gold = PALETTE.gold;
const overviewPitch = 77 * Math.PI / 180;
const unit = (n: number) => Math.max(0, Math.min(1, n));

function point() {
  return { x: 0, y: 0, depth: 0, scale: 1, radius: 0, from: 1, goal: 1, start: -Infinity, duration: 1, alpha: 1, twinkle: 0 };
}
type Point = ReturnType<typeof point>;

const textures = new Map<number, ReturnType<typeof makeCore>>();

function texture(size: number) {
  let value = textures.get(size);
  if (!value) {
    value = makeCore(size);
    textures.set(size, value);
  }
  return value;
}

type Camera = { x: number; y: number; z: number; yaw: number; pitch: number; zoom: number; drawer: number };
let mistTexture: HTMLCanvasElement | undefined;

export class GalaxyScene {
  yaw = 0;
  pitch = overviewPitch;
  private anchor = { x: 0, y: 0, z: 0, drawer: 0 };
  private flight: { from: Camera; to: Camera; start: number; duration: number } | null = null;
  private history: Camera[] = [];
  get flying(): boolean { return !!this.flight; }

  private sinYaw = 0;
  private cosYaw = 1;
  private sinPitch = 0;
  private cosPitch = 1;
  private cx = 0;
  private cy = 0;
  private radius = 1;
  private coreSize = 1;
  private lastYaw = NaN;
  private lastPitch = NaN;
  private homeLabelY = 0;
  private points: Point[];
  private order: number[];
  private lastMask?: boolean[];
  private lastFocus?: number | null;
  private backgroundLinks: number[] = [];
  private byDepth = (a: number, b: number) => this.points[a].depth - this.points[b].depth;
  private sectors: { name: string; count: string; tip: string; x: number; y: number; pos: Point; visible: boolean }[];
  private scratch = point();
  private core = texture(1024);
  private mist = mistTexture ??= makeMist();

  constructor(private data: VaultGraphData) {
    this.points = data.nodes.map(point);
    this.order = data.nodes.map((_, i) => i);
    const names = [...data.categoryCounts.keys()];
    const weights = names.map(name => Math.sqrt(data.categoryCounts.get(name)!) + 6);
    const total = weights.reduce((sum, w) => sum + w, 0);
    let angle = -Math.PI / 2;
    this.sectors = names.map((name, i) => {
      const arc = TAU * weights[i] / total;
      const mid = angle + arc / 2;
      const distance = i % 2 ? 0.73 : 0.59;
      for (const n of data.nodes) {
        if (n.category !== name || n === data.nodes[data.homeIndex]) continue;
        // Stable scatter keeps notes in place across metadata refreshes.
        let seed = 2166136261;
        for (let j = 0; j < n.path.length; j++) seed = Math.imul(seed ^ n.path.charCodeAt(j), 16777619);
        const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
        const hub = n.isMoc || n.tier === "hub";
        const r = hub ? 0.34 + random() * 0.45 : Math.sqrt(0.12 + random() * 0.88);
        const a = mid + (random() - 0.5) * arc * (hub ? 0.55 : 0.92) + (r - distance) * 0.48;
        n.x = r * Math.cos(a);
        n.y = r * Math.sin(a);
        n.z = (random() - 0.5) * (hub ? 0.05 : 0.30);
      }
      angle += arc;
      return {
        name, count: countLabel(data.categoryCounts.get(name)!, "note"), tip: "",
        x: Math.cos(mid) * distance, y: Math.sin(mid) * distance, pos: point(), visible: false
      };
    });

    // Long chords across the disk obscure entire sectors. Show them on focus.
    for (let i = 0; i < data.edges.length; i++) {
      const e = data.edges[i];
      const a = data.nodes[e.source], b = data.nodes[e.target];
      if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 < 0.30) this.backgroundLinks.push(i);
    }
  }

  private filterReady = false;
  private filterUntil = 0;
  private flashAt = -Infinity;
  private sectorName = "";
  private sectorAtMs = -Infinity;
  private star: number | null = null;
  private starAt = -Infinity;
  private retract = false;
  private retractFrom = 1;
  private pulseAt = -Infinity;
  private settleAt = -Infinity;
  private hoverIndex: number | null = null;
  private hoverExit = -Infinity;
  private lastFrame = -Infinity;
  private stretch = 1;
  animating = false;

  pulseCore(now: number): void { this.pulseAt = now; }
  cancelPulse(): void { this.pulseAt = -Infinity; }
  settle(now: number): void { this.settleAt = now; }

  select(index: number | null, now: number): void {
    if (index === null && (this.star === null || this.retract)) return;
    this.retract = index === null;
    this.retractFrom = this.retract ? unit((now - this.starAt) / 350) : 1;
    if (index !== null) this.star = index;
    this.starAt = now;
  }

  private visibility(p: Point, now: number): number {
    const u = unit((now - p.start) / p.duration);
    return p.from + (p.goal - p.from) * u * u * (3 - 2 * u);
  }

  private ring(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, alpha: number): void {
    ctx.globalAlpha = unit(alpha);
    ctx.strokeStyle = gold;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.stroke();
  }

  updateLabels(mask: boolean[], now = performance.now(), reduced = false): void {
    let hiding = false;
    for (let i = 0; i < mask.length; i++) {
      const p = this.points[i], goal = Number(mask[i]);
      if (!this.filterReady) {
        p.from = p.goal = p.alpha = goal;
      } else if (p.goal !== goal) {
        p.from = this.visibility(p, now);
        p.goal = goal;
        p.start = now + (reduced ? 0 : (i * 43) % 120);
        p.duration = reduced ? 150 : 480;
        this.filterUntil = Math.max(this.filterUntil, p.start + p.duration);
        if (!goal) hiding = true;
      }
    }
    this.filterReady = true;
    if (hiding && !reduced) this.flashAt = now + 425;
    else if (!hiding) this.flashAt = -Infinity;
    for (const sector of this.sectors) {
      let count = 0;
      const folders = new Set<string>();
      for (let i = 0; i < mask.length; i++) {
        const node = this.data.nodes[i];
        if (mask[i] && node.category === sector.name) {
          count++;
          folders.add(node.path.slice(0, node.path.lastIndexOf("/") + 1));
        }
      }
      sector.tip = [sectorLabel(sector.name), countLabel(count, "note"), countLabel(folders.size, "folder")].join(" · ");
      sector.count = count ? countLabel(count, "note") : "";
    }
  }

  sectorAt(x: number, y: number) {
    for (const sector of this.sectors) {
      if (sector.visible && Math.abs(sector.pos.x - x) <= 39 && Math.abs(sector.pos.y + 4 - y) <= 16) return sector;
    }
    return null;
  }

  private camera(zoom: number): Camera {
    return { ...this.anchor, yaw: this.yaw, pitch: this.pitch, zoom };
  }

  private frameNote(index: number, neighbors: number[], w: number, h: number): Camera {
    const pitch = this.pitch * 0.76;
    this.setProjection(pitch);
    const note = this.data.nodes[index], p = this.scratch;
    this.projectUnit(note.x, note.y, note.z, p);
    const x = p.x, y = p.y;
    let left = x, right = x, top = y, bottom = y;
    for (const i of neighbors) {
      const n = this.data.nodes[i];
      this.projectUnit(n.x, n.y, n.z, p);
      left = Math.min(left, p.x);
      right = Math.max(right, p.x);
      top = Math.min(top, p.y);
      bottom = Math.max(bottom, p.y);
    }
    const radius = Math.min(w * 0.43, h * 0.387);
    const halfW = Math.max(1, (w - (w < 720 ? 0 : Math.min(w * 0.36, 380))) / 2 - 46);
    const halfH = Math.max(1, h * (w < 720 ? 0.23 : 0.48) - 66);
    const zoom = Math.max(0.35, Math.min(2.8, 2 * halfW / ((right - left) * radius),
      2 * halfH / ((bottom - top) * radius)));
    // Keep the star as central as the bounds allow, then unproject at zero depth.
    const dx = Math.max(right - halfW / (zoom * radius), Math.min(x, left + halfW / (zoom * radius)));
    const dy = Math.max(bottom - halfH / (zoom * radius), Math.min(y, top + halfH / (zoom * radius))) / this.stretch;
    return {
      x: dx * this.cosYaw + dy * this.sinPitch * this.sinYaw, y: dy * this.cosPitch,
      z: dx * this.sinYaw - dy * this.sinPitch * this.cosYaw, yaw: this.yaw, pitch, zoom, drawer: 1
    };
  }

  flyTo(target: number | string | null, zoom: number, now: number, w = 1000, h = 700, neighbors: number[] = [], reduced = false): void {
    const sector = this.sectors.find(s => s.name === target);
    this.sectorName = sector?.name ?? "";
    this.sectorAtMs = now;
    this.cancelPulse();
    this.settleAt = -Infinity;
    this.yaw -= Math.round(this.yaw / TAU) * TAU;
    const from = this.camera(zoom);
    if (typeof target === "number") {
      // Switching notes in the same drawer keeps the original return view.
      if (!this.history.length) this.history.push(from);
      this.flight = { from, to: this.frameNote(target, neighbors, w, h), start: now, duration: 1400 };
      this.select(target, now + (reduced ? 0 : 1050));
      return;
    }
    this.history.length = 0;
    const to = {
      x: sector?.x ?? 0, y: sector?.y ?? 0, z: 0, drawer: 0, yaw: 0,
      pitch: sector ? 0.32 : overviewPitch, zoom: sector ? 1.7 : 1
    };
    this.flight = { from, to, start: now, duration: 950 };
  }

  cameraMoved(): void {
    this.history.length = 0;
    if (this.starAt > performance.now()) this.starAt = -Infinity;
  }

  leaveNote(zoom: number, now: number): void {
    const from = this.camera(zoom);
    const to = this.history.pop() ?? { ...from, zoom: Math.max(0.35, zoom * 0.88) };
    this.select(null, now);
    this.flight = { from, to: { ...to, drawer: 0 }, start: now, duration: 760 };
  }

  interrupt(): void {
    this.flight = null;
    this.sectorAtMs = this.settleAt = -Infinity;
    this.cancelPulse();
  }

  advanceFlight(now: number, reduced: boolean): number {
    const { from, to, start, duration } = this.flight!;
    if (reduced && this.starAt > now) this.starAt = now;
    const u = reduced ? 1 : unit((now - start) / duration);
    const k = u * u * (3 - 2 * u);
    this.anchor.x = from.x + (to.x - from.x) * k;
    this.anchor.y = from.y + (to.y - from.y) * k;
    this.anchor.z = from.z + (to.z - from.z) * k;
    this.anchor.drawer = from.drawer + (to.drawer - from.drawer) * k;
    this.yaw = from.yaw + (to.yaw - from.yaw) * k;
    this.pitch = from.pitch + (to.pitch - from.pitch) * k;
    if (u === 1) this.flight = null;
    return from.zoom + (to.zoom - from.zoom) * k;
  }

  copyCamera(prior: GalaxyScene): void {
    this.yaw = prior.yaw;
    this.pitch = prior.pitch;
    this.anchor = prior.anchor;
    this.flight = prior.flight;
    this.history = prior.history;
  }

  private setProjection(pitch: number): void {
    this.cosYaw = Math.cos(this.yaw);
    this.sinYaw = Math.sin(this.yaw);
    this.cosPitch = Math.cos(pitch);
    this.sinPitch = Math.sin(pitch);
    this.stretch = 1 + 1.85 * this.sinPitch ** 6 * this.cosYaw ** 4;
  }

  private projectUnit(x: number, y: number, z: number, out: Point): void {
    const rotatedZ = z * this.cosYaw - x * this.sinYaw;
    out.depth = rotatedZ * this.cosPitch + y * this.sinPitch;
    out.scale = focal / (focal - out.depth);
    out.x = (x * this.cosYaw + z * this.sinYaw) * out.scale;
    out.y = (y * this.cosPitch - rotatedZ * this.sinPitch) * out.scale * this.stretch;
  }

  private project(x: number, y: number, z: number, out: Point): void {
    this.projectUnit(x, y, z, out);
    out.x = this.cx + out.x * this.radius;
    out.y = this.cy + out.y * this.radius;
  }

  pick(x: number, y: number, mask: boolean[]): number | null {
    const home = this.data.homeIndex;
    if (home >= 0 && mask[home] && this.coversStar(x, y)) return home;
    let best = Infinity;
    let hit = null;
    for (let j = this.order.length - 1; j >= 0; j--) {
      const i = this.order[j];
      if (!mask[i] || i === home) continue;
      const p = this.points[i];
      if (!p.radius || p.alpha < 0.35) continue;
      const d = (x - p.x) ** 2 + (y - p.y) ** 2;
      if (d < best && d <= (p.radius + 5) ** 2) {
        best = d;
        hit = i;
      }
    }
    return hit;
  }

  private coversStar(x: number, y: number): boolean {
    return (x - this.cx) ** 2 + (y - this.cy) ** 2 <= (this.coreSize * 1.15) ** 2 ||
      (Math.abs(x - this.cx) < 22 && Math.abs(y - this.homeLabelY + 5) < 9);
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, zoom: number, t: number,
       s: BlackholeSettings, mask: boolean[], hover: number | null, selected: number | null,
       now = performance.now()): void {
    const { nodes, homeIndex } = this.data;
    const reduced = s.reducedMotion;
    const age = Math.max(0, now - this.starAt);
    const approach = !this.retract && !reduced ? unit(1 + (now - this.starAt) / 1050) : 0;
    const exit = this.retract ? unit(age / (reduced ? 150 : 210)) : 0;
    if (exit === 1 || (this.star !== null && this.star !== selected && !this.retract)) this.star = null;
    const focus = this.star ?? selected ?? hover;
    const enter = unit((this.retract ? this.retractFrom * 350 : age) / (reduced ? 150 : 250));
    const strength = this.star === null ? 0 : (1 - (1 - enter) ** 2) * (1 - exit * exit);
    const pulse = reduced ? 1 : unit((now - this.pulseAt) / 400);
    const flash = reduced ? 0 : Math.sin(Math.PI * unit((now - this.flashAt) / 200));
    const settle = reduced ? 1 : unit((now - this.settleAt) / 260);
    zoom *= 1 + 0.02 * (1 - settle) ** 3;
    if (hover !== null) {
      this.hoverIndex = hover;
      this.hoverExit = Infinity;
    } else if (this.hoverExit === Infinity) this.hoverExit = now;
    const fade = 1 - unit((now - this.hoverExit) / 140);
    if (!fade) this.hoverIndex = null;
    const dt = now - this.lastFrame;
    this.animating = now <= this.filterUntil || pulse < 1 || settle < 1 ||
      (this.star !== null && age < (reduced ? 150 : this.retract ? 210 : 480)) ||
      (hover === null && fade > 0) || (!reduced && (now < this.flashAt + 200 || now < this.sectorAtMs + 340));
    const streak = !reduced && !s.performanceMode && dt > 0 && dt < 70 && !!this.flight;
    const moving = !s.reducedMotion && s.animationIntensity > 0.01;
    this.cx = w * 0.5;
    this.cy = h * 0.52;
    this.radius = Math.min(w * 0.43, h * 0.387) * zoom;
    this.coreSize = Math.max(10, this.radius * 0.115);
    this.setProjection(this.pitch);
    const a = this.anchor;
    this.project(a.x, a.y, a.z, this.scratch);
    this.cx += this.cx - this.scratch.x;
    this.cy += this.cy - this.scratch.y;
    if (w < 720) this.cy -= h * 0.25 * a.drawer;
    else this.cx -= Math.min(380, w * 0.36) * 0.5 * a.drawer;
    this.homeLabelY = this.cy + this.coreSize * 1.82 + 12;
    const dx = moving ? this.sinYaw * 42 + Math.sin(t * 0.065) * 18 : 0;
    const dy = moving ? this.sinPitch * 36 + Math.cos(t * 0.04) * 16 : 0;
    ctx.fillStyle = "#020203";
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = Math.min(1, s.backgroundBrightness * s.backgroundOpacity * 0.42);
    const mistW = Math.max(w * 1.32, h * 1.4);
    ctx.drawImage(this.mist, dx + (w - mistW) / 2, dy - h * 0.16, mistW, h * 1.32);
    ctx.globalAlpha = 1;
    this.drawRings(ctx, t, moving && !s.performanceMode);
    ctx.strokeStyle = "#eef2ff";
    ctx.lineWidth = 0.8;

    const size = Math.sqrt(zoom) * s.nodeSizeMultiplier;
    if (nodes.length > 5000 && (this.lastMask !== mask || this.lastFocus !== focus)) {
      for (const i of this.order) this.points[i].alpha = this.points[i].radius = 0;
      this.order = drawIndices(this.data, mask, focus);
      this.lastMask = mask;
      this.lastFocus = focus;
      this.lastYaw = NaN;
    }
    for (const i of this.order) {
      const n = nodes[i];
      const p = this.points[i];
      const oldX = p.x, oldY = p.y;
      p.twinkle = 0;
      p.alpha = this.filterReady ? this.visibility(p, now) : Number(mask[i]);
      if (!p.alpha) { p.radius = 0; continue; }
      if (p.alpha < 1 && !reduced) {
        const angle = (1 - p.alpha) * 3.4;
        const cos = Math.cos(angle) * p.alpha, sin = Math.sin(angle) * p.alpha;
        this.project(n.x * cos - n.y * sin, n.y * cos + n.x * sin, n.z * p.alpha, p);
      } else this.project(n.x, n.y, n.z, p);
      if (pulse < 1) {
        const dist = Math.hypot(p.x - this.cx, p.y - this.cy);
        const wave = unit((pulse - dist / this.radius * 0.32) * 1.3);
        const push = 0.15 * Math.sin(wave * TAU) * (1 - wave) * unit(1 - dist / this.radius);
        p.x += (p.x - this.cx) * push;
        p.y += (p.y - this.cy) * push;
      }
      if (streak && p.radius && p.alpha === 1 && i !== homeIndex) {
        const dx = oldX - p.x, dy = oldY - p.y;
        const speed = Math.sqrt(dx * dx + dy * dy) * 16 / dt;
        if (speed > 1.5) {
          const length = Math.min(1.15, 20 / speed) * 16 / dt;
          ctx.globalAlpha = 0.32 * unit((speed - 1.5) / 14);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + dx * length, p.y + dy * length);
          ctx.stroke();
        }
      }
      p.radius = mask[homeIndex] && this.coversStar(p.x, p.y) ? 0 :
        n.baseRadius * 0.51 * size * p.scale * (reduced ? 1 : Math.sqrt(p.alpha));
    }
    if (this.lastFrame <= this.filterUntil || this.lastYaw !== this.yaw || this.lastPitch !== this.pitch) {
      this.order.sort(this.byDepth);
      this.lastYaw = this.yaw;
      this.lastPitch = this.pitch;
    }
    this.lastFrame = now;
    this.drawLinks(ctx, mask, focus, s, t, moving, age, exit, strength);
    for (const i of this.order) {
      if (i === homeIndex) continue;
      const n = nodes[i];
      const p = this.points[i];
      if (!p.radius) continue;
      if (p.x < -20 || p.x > w + 20 || p.y < -20 || p.y > h + 20) continue;
      const hot = i === hover || i === selected || i === this.star;
      const flare = !reduced && i === this.star && !this.retract ? Math.sin(Math.PI * unit(age / 320)) : 0;
      const bright = n.tier === "hub" || n.isMoc;
      const emphasis = i === this.star ? Math.max(approach, strength) : 1;
      const r = p.radius + (hot && !reduced ? 1.7 * emphasis : 0) + flare * 3 + p.twinkle * 2;
      const intensity = (bright ? 0.95 : n.degree ? 0.77 : 0.46) + p.depth * 0.42;
      const alpha = p.alpha * (hot ? 1 : Math.min(1, p.twinkle +
        Math.max(0.1, Math.min(1, s.starBrightness * intensity)) * (focus === null ? 1 : 0.54)));
      ctx.fillStyle = hot ? gold : s.colorBySector ? n.color
        : bright ? "#ffffff" : "#dce1e8";
      if (!s.performanceMode && s.nodeGlowIntensity && (bright || hot || p.depth > 0.38)) {
        ctx.globalAlpha = unit(alpha * s.nodeGlowIntensity * (0.13 + flare * 0.25)) * emphasis;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 2.8, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, TAU);
      ctx.fill();
      if (hot) {
        if (i === this.star) ctx.globalAlpha = strength;
        ctx.strokeStyle = gold;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 4, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    const r = this.coreSize;
    if (this.star !== null && !reduced && now >= this.starAt && this.retractFrom > 0) {
      const p = this.points[this.star];
      const u = this.retract ? exit : unit(age / 400);
      if (u < 1) this.ring(ctx, p.x, p.y, 5 + (this.retract ? 28 * (1 - u * u) : 46 * (1 - (1 - u) ** 2)), 1 - u);
    }
    ctx.globalAlpha = 1;
    if (mask[homeIndex]) {
      const pixels = r * 8 * (ctx.canvas?.width / w || 1);
      this.core = texture(pixels > 2000 ? 3072 : pixels > 1024 ? 2048 : 1024);
      this.drawCore(ctx, moving ? t * 0.17 : 0);
      if (flash > 0.001) {
        ctx.globalAlpha = flash * 0.5;
        ctx.drawImage(this.core.flare, this.cx - r * 2, this.cy - r * 2, r * 4, r * 4);
      }
      if (pulse < 1) this.ring(ctx, this.cx, this.cy, r + this.radius * 0.54 * (1 - (1 - pulse) ** 2), 1 - pulse);
      ctx.globalAlpha = 1;
      ctx.textAlign = "center";
      ctx.font = "500 12px system-ui";
      ctx.strokeStyle = "#0f0b09e0";
      ctx.lineWidth = 4;
      ctx.strokeText(message("core"), this.cx, this.homeLabelY);
      ctx.fillStyle = "#ffe4bc";
      ctx.fillText(message("core"), this.cx, this.homeLabelY);
    }
    this.drawLabels(ctx, focus, reduced ? Infinity : now);
    if (focus !== null && (focus === this.star || focus === selected)) {
      ctx.globalAlpha = this.star === null ? 1 : strength;
      this.drawTitle(ctx, focus, w, reduced ? 0 : (1 - ctx.globalAlpha) * 5);
    }
    if (this.hoverIndex !== null && this.hoverIndex !== (this.star ?? selected) && mask[this.hoverIndex]) {
      ctx.globalAlpha = fade;
      this.drawTitle(ctx, this.hoverIndex, w, 0);
    }
    ctx.globalAlpha = 1;
  }

  private drawTitle(ctx: CanvasRenderingContext2D, index: number, w: number, rise: number): void {
    const p = this.points[index];
    const title = this.data.nodes[index].title;
    ctx.font = "500 13px system-ui";
    const width = Math.min(Math.max(1, w - 16), ctx.measureText(title).width + 22);
    const x = Math.max(8, Math.min(w - width - 8, p.x - width / 2));
    const offset = index === this.data.homeIndex ? this.coreSize + 12 : 12;
    const y = (p.y < offset + 38 ? p.y + offset : p.y - offset - 30) + rise;
    ctx.fillStyle = "#19191bf5";
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, width, 30, 6);
    else ctx.rect(x, y, width, 30);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.fillText(title, x + width / 2, y + 20, Math.max(1, width - 18));
  }

  private drawCore(ctx: CanvasRenderingContext2D, spin: number): void {
    // The line of nodes has zero camera depth. Its positive perpendicular is the near half.
    const diskAngle = Math.atan2(this.sinYaw, this.cosYaw * this.sinPitch);
    const splitAngle = Math.atan2(this.sinYaw * this.cosPitch, this.sinPitch);
    const ratio = this.cosYaw * this.cosPitch;
    const tilt = Math.sqrt(Math.max(0, 1 - ratio ** 2));
    const r = this.coreSize;
    ctx.save();
    ctx.translate(this.cx, this.cy);
    ctx.scale(r, r);
    ctx.rotate(diskAngle);
    // Draw the continuous outer disk once, then restore only its near side over the shadow.
    this.drawDisk(ctx, spin - splitAngle, ratio, false);

    ctx.fillStyle = "#060504";
    ctx.beginPath();
    ctx.arc(0, 0, 0.82, 0, TAU);
    ctx.fill();
    ctx.drawImage(this.core.photon, -2, -2, 4, 4);

    // Lensing stays circular as the physical disk turns edge-on.
    ctx.globalAlpha = tilt * tilt;
    ctx.save();
    ctx.rotate(-diskAngle);
    ctx.drawImage(this.core.lens, -2, -2, 4, 4);
    ctx.restore();
    ctx.globalAlpha = 1;
    this.drawDisk(ctx, spin - splitAngle, ratio, true);
    if (Math.abs(ratio) < 0.34) {
      ctx.globalAlpha = unit((0.34 - Math.abs(ratio)) * 7);
      ctx.drawImage(this.core.beam, -3.8, -0.12, 7.6, 0.24);
    }
    ctx.globalAlpha = tilt;
    ctx.drawImage(this.core.flare, -2.52, -1.5, 3, 3);
    ctx.restore();
  }

  private drawDisk(ctx: CanvasRenderingContext2D, angle: number, ratio: number, front: boolean): void {
    ctx.save();
    if (front) {
      ctx.beginPath();
      ctx.arc(0, 0, 0.832, 0, TAU);
      ctx.clip();
    }
    // Keep a finite luminous thickness even when the disk normal lies in the screen.
    const height = Math.max(0.035, Math.abs(ratio));
    ctx.scale(1, ratio < 0 ? -height : height);
    if (front) {
      ctx.beginPath();
      ctx.rect(-4, 0, 8, 4);
      ctx.clip();
    }
    ctx.rotate(angle);
    ctx.drawImage(this.core.disk, -4, -4, 8, 8);
    ctx.restore();
  }

  private drawLinks(ctx: CanvasRenderingContext2D, mask: boolean[], focus: number | null,
                    s: BlackholeSettings, t: number, moving: boolean, age: number, exit: number, strength: number): void {
    const edges = this.data.edges;
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = "#d5d9df";
    const face = Math.abs(this.cosYaw * this.cosPitch);
    const limit = this.data.nodes.length > 5000 ? 3000 : Infinity;
    const density = Math.min(0.68, 850 / Math.min(limit, this.backgroundLinks.length), this.radius / 320);
    ctx.globalAlpha = s.connectionOpacity * (focus === null ? 0.7 : 0.24) * (0.18 + face * 0.82) * density;
    ctx.beginPath();
    let budget = limit;
    for (let i = 0; i < this.backgroundLinks.length && budget > 0; i += s.performanceMode ? 4 : 1) {
      const { source, target } = edges[this.backgroundLinks[i]];
      if (!mask[source] || !mask[target] || source === focus || target === focus) continue;
      const a = this.points[source], b = this.points[target];
      if (!a.alpha || !b.alpha) continue;
      budget--;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
    if (focus === null) return;
    ctx.strokeStyle = "#f6f7fa";
    ctx.fillStyle = "#fff";
    ctx.globalAlpha = 0.74 * (this.star !== null && (s.reducedMotion || this.retract) ? strength : 1);
    ctx.lineWidth = 0.95;
    let rank = 0;
    ctx.beginPath();
    for (const i of this.data.neighbors[focus]) {
      if (!mask[focus] || !mask[i]) continue;
      const a = this.points[focus], b = this.points[i];
      if (!a.alpha || !b.alpha) continue;
      const delay = Math.min(125, rank++ * 19);
      let progress = 1;
      if (!s.reducedMotion && this.star !== null) {
        const elapsed = this.retract ? this.retractFrom * 350 * (1 - exit * exit) : age;
        const u = unit((elapsed - delay) / 225);
        progress = 1 - (1 - u) ** 2;
        if (!this.retract && u === 1) b.twinkle = Math.sin(Math.PI * unit((age - delay - 225) / 130));
      }
      if (!progress) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(a.x + (b.x - a.x) * progress, a.y + (b.y - a.y) * progress);
      if (progress === 1 && moving && s.enablePulseOnSelect && !s.performanceMode) {
        const step = (t * 0.45 + i * 0.14) % 1;
        ctx.fillRect(a.x + (b.x - a.x) * step - 1, a.y + (b.y - a.y) * step - 1, 2, 2);
      }
    }
    ctx.stroke();
  }

  private drawRings(ctx: CanvasRenderingContext2D, t: number, comets: boolean): void {
    const p = this.scratch;
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = ctx.fillStyle = "#e6e8eb";
    for (let j = 0; j < 3; j++) {
      const radius = 1.19 + j * 0.16;
      ctx.globalAlpha = (0.12 - j * 0.02) * Math.min(1, 0.2 + Math.abs(this.cosYaw) * 5);
      ctx.beginPath();
      for (let i = 0; i <= 160; i++) {
        const a = TAU * i / 160;
        this.project(Math.cos(a) * radius, Math.sin(a) * radius, 0, p);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
      if (!comets) continue;
      const phase = t * (0.21 + j * 0.04) + j * 2.3;
      const fade = Math.max(0, Math.sin(phase * 2 + 1));
      if (!fade) continue;
      for (let i = 0; i <= 24; i++) {
        const x = p.x, y = p.y;
        const a = phase + (i - 24) * 0.014;
        this.project(Math.cos(a) * radius, Math.sin(a) * radius, 0, p);
        if (!i) continue;
        ctx.globalAlpha = fade * i / 24;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.8 * p.scale, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawLabels(ctx: CanvasRenderingContext2D, focus: number | null, now: number): void {
    const face = Math.abs(this.cosYaw * this.cosPitch) * this.stretch;
    if (face < 0.1) {
      for (const sector of this.sectors) sector.visible = false;
      return;
    }
    ctx.textAlign = "center";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#060607ed";
    ctx.lineWidth = 4;
    for (let i = 0; i < this.sectors.length; i++) {
      const sector = this.sectors[i];
      sector.visible = false;
      if (!sector.count) continue;
      const p = sector.pos;
      this.project(sector.x, sector.y, 0, p);
      const distance = Math.hypot(p.x - this.cx, p.y - this.cy);
      const alpha = Math.min(1, (face - 0.1) * 3, (distance - this.coreSize * 1.8 - 10) / 35);
      if (alpha <= 0) continue;
      let overlap = false;
      for (let k = 0; k < i; k++) {
        const other = this.sectors[k];
        if (other.visible && Math.abs(other.pos.x - p.x) < 86 && Math.abs(other.pos.y - p.y) < 36) overlap = true;
      }
      if (overlap) continue;
      sector.visible = true;
      ctx.globalAlpha = alpha * (focus === null ? 1 : 0.48) * Math.min(1, p.scale);
      const pulse = sector.name === this.sectorName ? Math.sin(Math.PI * unit((now - this.sectorAtMs) / 340)) : 0;
      if (pulse > 0.001) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(1 + pulse * 0.14, 1 + pulse * 0.14);
        ctx.translate(-p.x, -p.y);
        ctx.shadowColor = "#fff4ca";
        ctx.shadowBlur = pulse * 12;
      }
      ctx.font = "600 12px system-ui";
      ctx.fillStyle = "#f1f2f4";
      ctx.strokeText(sectorLabel(sector.name), p.x, p.y, 126);
      ctx.fillText(sectorLabel(sector.name), p.x, p.y, 126);
      ctx.font = "11px system-ui";
      ctx.fillStyle = "#bfc2c8";
      ctx.strokeText(sector.count, p.x, p.y + 15);
      ctx.fillText(sector.count, p.x, p.y + 15);
      if (pulse > 0.001) ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
}

function makeCore(size: number) {
  let seed = 419;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const disk = document.createElement("canvas");
  disk.width = disk.height = size;
  const ctx = disk.getContext("2d")!;
  ctx.scale(size / 1024, size / 1024);
  ctx.translate(512, 512);
  const glow = ctx.createRadialGradient(0, 0, 110, 0, 0, 500);
  glow.addColorStop(0, "#ffc06900");
  glow.addColorStop(0.07, "#ffd28ab0");
  glow.addColorStop(0.12, "#fff2c8");
  glow.addColorStop(0.2, "#ffc27d85");
  glow.addColorStop(0.44, "#e195502b");
  glow.addColorStop(1, "#f4a85100");
  ctx.fillStyle = glow;
  ctx.fillRect(-512, -512, 1024, 1024);
  for (let i = 0; i < 1900; i++) {
    const a = random() * TAU;
    const radius = 132 + random() ** 1.7 * 325;
    const falloff = (460 - radius) / 328;
    ctx.globalAlpha = (0.1 + random() * 0.64) * falloff;
    ctx.strokeStyle = i % 5 === 0 ? "#9a5229" : i % 3 === 0 ? "#ffce87" : "#fff8e3";
    ctx.lineWidth = 0.35 + random() * 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, radius, a, a + 0.006 + random() ** 3 * falloff * 0.9);
    ctx.stroke();
  }

  const photon = document.createElement("canvas");
  photon.width = photon.height = size / 2;
  const rim = photon.getContext("2d")!;
  rim.scale(size / 1024, size / 1024);
  rim.translate(256, 256);
  const glowRing = rim.createRadialGradient(0, 0, 96, 0, 0, 118);
  glowRing.addColorStop(0, "#ffa94900");
  glowRing.addColorStop(0.37, "#ffd28a52");
  glowRing.addColorStop(0.42, "#ffebbfbb");
  glowRing.addColorStop(0.51, "#ffcd8038");
  glowRing.addColorStop(1, "#ffd48100");
  rim.fillStyle = glowRing;
  rim.fillRect(-120, -120, 240, 240);
  const doppler = rim.createLinearGradient(-108, 0, 108, 0);
  doppler.addColorStop(0, "#fffbea");
  doppler.addColorStop(0.55, "#ffe0a8b3");
  doppler.addColorStop(1, "#e89c4b36");
  rim.strokeStyle = doppler;
  rim.lineWidth = 0.85;
  rim.beginPath();
  rim.arc(0, 0, 105.1, 0, TAU);
  rim.stroke();

  const lens = document.createElement("canvas");
  lens.width = lens.height = size / 2;
  const arc = lens.getContext("2d")!;
  arc.scale(size / 1024, size / 1024);
  arc.translate(256, 256);
  const halo = arc.createRadialGradient(0, 0, 98, 0, 0, 250);
  halo.addColorStop(0, "#ffdf9500");
  halo.addColorStop(0.07, "#ffdf95c0");
  halo.addColorStop(0.25, "#f0a55170");
  halo.addColorStop(1, "#f0a55100");
  arc.fillStyle = halo;
  arc.fillRect(-256, -256, 512, 512);
  for (let i = 0; i < 90; i++) {
    const a = random() * TAU;
    arc.globalAlpha = random() * 0.52;
    arc.lineWidth = 0.25 + random() * 1.45;
    arc.strokeStyle = i % 2 ? "#fff8e3" : "#ffce87";
    arc.beginPath();
    arc.arc(0, 0, 111 + random() ** 2 * 28, a, a + 0.6 + random() * 2.4);
    arc.stroke();
  }

  arc.strokeStyle = doppler;
  arc.shadowBlur = size / 240;
  arc.shadowColor = "#ffcb76";
  for (const radius of [108, 115]) {
    arc.globalAlpha = radius === 108 ? 1 : 0.57;
    arc.lineWidth = radius === 108 ? 1.85 : 0.85;
    arc.beginPath();
    arc.arc(0, 0, radius, Math.PI * 0.93, TAU + 0.12);
    arc.stroke();
  }
  arc.strokeStyle = "#fff5cd";
  arc.shadowBlur = size / 190;
  arc.lineWidth = 1.25;
  for (let side = 0; side < 2; side++) {
    arc.globalAlpha = side ? 0.34 : 0.96;
    arc.beginPath();
    arc.arc(0, 0, 106.8, side ? 0.16 : Math.PI + 0.16, side ? Math.PI - 0.16 : TAU - 0.16);
    arc.stroke();
  }

  const flare = document.createElement("canvas");
  flare.width = flare.height = 384;
  const light = flare.getContext("2d")!;
  const hot = light.createRadialGradient(192, 192, 4, 192, 192, 190);
  hot.addColorStop(0, "#fff");
  hot.addColorStop(0.18, "#fff1ceeb");
  hot.addColorStop(0.48, "#ffbb6353");
  hot.addColorStop(1, "#ffb36300");
  light.fillStyle = hot;
  light.fillRect(0, 0, 384, 384);
  const beam = document.createElement("canvas");
  beam.width = 512;
  beam.height = 32;
  const edge = beam.getContext("2d")!;
  const stripe = edge.createLinearGradient(0, 0, 512, 0);
  stripe.addColorStop(0, "#ffb56700");
  stripe.addColorStop(0.36, "#fff3d4");
  stripe.addColorStop(0.58, "#fffbee");
  stripe.addColorStop(1, "#ffb56700");
  edge.fillStyle = stripe;
  for (let i = 1; i <= 8; i++) {
    edge.globalAlpha = 1 / i;
    edge.fillRect(0, 16 - i * 2, 512, i * 4);
  }
  return { disk, lens, flare, beam, photon };
}

function makeMist(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  const cloud = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  cloud.addColorStop(0, "#d8dce0");
  cloud.addColorStop(1, "#d8dce000");
  for (let i = 0; i < 4200; i++) {
    const x = Math.random() * 768;
    const y = 530 - x * 0.72 + (Math.random() + Math.random() - 1) * 195;
    const size = 3 + Math.random() ** 4 * 46;
    ctx.setTransform(size, 0, 0, size, x, y);
    ctx.globalAlpha = 0.035 + Math.random() * 0.04;
    ctx.fillStyle = cloud;
    ctx.fillRect(-1, -1, 2, 2);
  }
  ctx.resetTransform();
  ctx.globalAlpha = 1;
  ctx.filter = "blur(2px)";
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(canvas, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.filter = "none";
  ctx.fillStyle = "#fff";
  for (let i = 0; i < 620; i++) {
    ctx.globalAlpha = Math.random() * 0.55;
    ctx.fillRect(Math.random() * 768, Math.random() * 512, 0.65, 0.65);
  }
  return canvas;
}
