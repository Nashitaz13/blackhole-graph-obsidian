import { App, TFile, moment, normalizePath } from "obsidian";
import { BlackholeSettings, ConstellationEdge, PALETTE, StarNode, StarTier, VaultGraphData } from "./types";
import { sectorColor, sectorLabel } from "./sectors";

interface GraphColorGroup {
  query: string;
  color: { rgb: number };
}

function rgbIntToHex(rgb: number): string {
  const hex = (rgb & 0xffffff).toString(16).padStart(6, "0");
  return `#${hex}`;
}

export function searchKey(value: string): string {
  return value.normalize("NFC").toLowerCase();
}

export function mocPattern(value: string): RegExp | null {
  if (!value) return null;
  try { return new RegExp(value, "iu"); }
  catch { return null; }
}

function metadata(app: App, file: TFile, pattern: RegExp | null) {
  const cache = app.metadataCache.getFileCache(file);
  const fm = cache?.frontmatter;
  const yamlType = typeof fm?.type === "string" ? fm.type.trim().toLowerCase() : "";
  const tags = new Set<string>();
  for (const raw of [fm?.tags, fm?.tag, cache?.tags?.map(item => item.tag)]) {
    const values = typeof raw === "string" ? raw.split(/[,\s]+/) : Array.isArray(raw) ? raw : [];
    for (const value of values) {
      if (typeof value !== "string") continue;
      const tag = searchKey(value.trim().replace(/^#/, ""));
      if (tag) tags.add(tag);
    }
  }
  return { tags: [...tags], isMoc: yamlType === "moc" || tags.has("moc") || !!pattern?.test(file.basename) };
}

function matchGraphGroupColor(
  file: TFile,
  tags: string[],
  groups: GraphColorGroup[]
): string | null {
  const pathLower = file.path.toLowerCase();
  const nameLower = file.basename.toLowerCase();
  for (const group of groups) {
    const q = (group.query || "").trim();
    if (!q) continue;
    const pathMatch = q.match(/^path:"([^"]+)"$/i);
    if (pathMatch) {
      if (pathLower.includes(pathMatch[1].toLowerCase())) {
        return rgbIntToHex(group.color.rgb);
      }
      continue;
    }
    const tagMatch = q.match(/^tag:#?([^\s]+)$/i) || q.match(/^#([^\s]+)$/);
    if (tagMatch) {
      const targetTag = searchKey(tagMatch[1]);
      if (tags.some((t) => t === targetTag || t.startsWith(`${targetTag}/`))) {
        return rgbIntToHex(group.color.rgb);
      }
      continue;
    }
    const fileMatch = q.match(/^file:"?([^"]+)"?$/i);
    if (fileMatch && nameLower.includes(fileMatch[1].toLowerCase())) {
      return rgbIntToHex(group.color.rgb);
    }
  }
  return null;
}

async function readGraphColorGroups(app: App): Promise<GraphColorGroup[]> {
  try {
    const raw = await app.vault.adapter.read(normalizePath(app.vault.configDir + "/graph.json"));
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed?.colorGroups)) {
      return parsed.colorGroups.filter((group: GraphColorGroup) =>
        typeof group?.query === "string" && Number.isFinite(group.color?.rgb));
    }
  } catch {
    // Ignore missing or unreadable graph.json
  }
  return [];
}

function countConnectedComponents(adj: number[][]): number {
  const nodeCount = adj.length;
  const visited = new Uint8Array(nodeCount);
  let components = 0;
  const stack: number[] = [];
  for (let i = 0; i < nodeCount; i++) {
    if (visited[i] || adj[i].length === 0) continue;
    components++;
    visited[i] = 1;
    stack.push(i);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const nb of adj[cur]) {
        if (!visited[nb]) {
          visited[nb] = 1;
          stack.push(nb);
        }
      }
    }
  }
  return components;
}

interface DailyOptions { folder?: string; format?: string; enabled?: boolean }

export async function dailyOptions(app: App, settings: BlackholeSettings): Promise<DailyOptions | null> {
  if (settings.dailySource === "off") return null;
  if (settings.dailySource === "custom") return { folder: settings.dailyFolder, format: settings.dailyFormat };
  // These optional APIs are not part of Obsidian's public types.
  const host = app as App & {
    internalPlugins?: { plugins?: Record<string, { enabled?: boolean; instance?: { options?: DailyOptions } }> };
    plugins?: { plugins?: Record<string, { settings?: { daily?: DailyOptions } }> };
  };
  const core = host.internalPlugins?.plugins?.["daily-notes"];
  if (core?.enabled !== false) {
    if (core?.instance?.options) return core.instance.options;
    try {
      const raw = await app.vault.adapter.read(normalizePath(app.vault.configDir + "/daily-notes.json"));
      const config = JSON.parse(raw);
      if (config && typeof config === "object" && !Array.isArray(config)) return config;
    } catch {
      // A missing or unreadable configuration can still fall back to Periodic Notes.
    }
    if (core?.enabled) return {};
  }
  const periodic = host.plugins?.plugins?.["periodic-notes"]?.settings?.daily;
  return periodic && periodic.enabled !== false ? periodic : null;
}

export function latestDaily(nodes: StarNode[], options: DailyOptions | null): StarNode[] {
  if (!options || typeof (options.folder ?? "") !== "string" || typeof (options.format ?? "") !== "string") return [];
  const folder = options.folder ? normalizePath(options.folder) : "";
  const prefix = folder && folder !== "/" ? folder + "/" : "";
  const format = options.format || "YYYY-MM-DD";
  const dates: { node: StarNode; time: number }[] = [];
  for (const node of nodes) {
    if (!node.path.startsWith(prefix)) continue;
    const value = node.path.slice(prefix.length, -3);
    const date = moment(value, format, true);
    if (date.isValid() && date.format(format) === value) dates.push({ node, time: date.valueOf() });
  }
  return dates.sort((a, b) => b.time - a.time).slice(0, 5).map(d => d.node);
}

export async function buildVaultGraphData(app: App, settings: BlackholeSettings): Promise<VaultGraphData> {
  const [colorGroups, daily] = await Promise.all([
    settings.useGraphJsonColorGroups ? readGraphColorGroups(app) : [],
    dailyOptions(app, settings)
  ]);
  const allMd = app.vault.getMarkdownFiles();
  const excluded = settings.excludedFolders.map(path => normalizePath(path) + "/");
  const files = allMd.filter(file =>
    !(settings.hideAssetMermaidNotes && /-mermaid\.md$/i.test(file.path)) &&
    !excluded.some(prefix => file.path.startsWith(prefix)));
  const nodeIndexByPath = new Map(files.map((file, i) => [file.path, i]));
  const outgoing: number[][] = files.map(() => []);
  const incoming: number[][] = files.map(() => []);
  const edges: ConstellationEdge[] = [];
  const counts = new Map<string, number>();
  const pattern = mocPattern(settings.mocPattern);
  const entries = files.map((file, source) => {
    for (const path of Object.keys(app.metadataCache.resolvedLinks[file.path] ?? {})) {
      const target = nodeIndexByPath.get(path);
      if (target === undefined || source === target) continue;
      outgoing[source].push(target);
      incoming[target].push(source);
      edges.push({ source, target });
    }
    const meta = metadata(app, file, pattern);
    const firstTag = meta.tags[0]?.split("/")[0];
    const top = file.path.split("/", 1)[0];
    const key = settings.sectorMode === "tag" && firstTag ? "tag:" + firstTag :
      file.path.includes("/") ? "folder:" + top : "root";
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { file, key, ...meta };
  });

  const ranked = [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0));
  const categoryCounts = new Map(ranked.slice(0, 8));
  if (ranked.length > 8) categoryCounts.set("other", ranked.slice(8).reduce((sum, [, n]) => sum + n, 0));
  const nodes: StarNode[] = entries.map(({ file, key, tags, isMoc }, idx) => {
    const category = categoryCounts.has(key) ? key : "other";
    const backlinks = incoming[idx].length;
    const outlinks = outgoing[idx].length;
    const degree = backlinks + outlinks;
    let tier: StarTier = "regular";
    if (degree === 0) tier = "orphan";
    else if (isMoc) tier = "moc";
    else if (backlinks >= 8 || degree >= 14) tier = "hub";
    else if (backlinks >= 3 || degree >= 6) tier = "important";

    let baseRadius = 1.45;
    if (tier === "moc") baseRadius = 3.6 + Math.min(2.0, Math.sqrt(degree) * 0.28);
    else if (tier === "hub") baseRadius = 2.7 + Math.min(1.4, Math.sqrt(degree) * 0.22);
    else if (tier === "important") baseRadius = 2.0 + Math.min(0.85, Math.sqrt(degree) * 0.14);
    else if (tier === "orphan") baseRadius = 1.05;

    const color = isMoc ? sectorColor(category) : !degree ? PALETTE.cosmicDust :
      matchGraphGroupColor(file, tags, colorGroups) ?? sectorColor(category);
    return {
      path: file.path, title: file.basename,
      searchKey: searchKey(file.path + "\n" + sectorLabel(category)),
      mtime: file.stat.mtime, ctime: file.stat.ctime, category, color, isMoc,
      backlinks, outlinks, degree, tier, tags, x: 0, y: 0, z: 0,
      baseRadius
    };
  });
  let homeIndex = nodeIndexByPath.get(settings.homePath) ?? -1;
  if (homeIndex === -1) {
    nodes.forEach((node, i) => {
      const best = nodes[homeIndex];
      if (!best || (node.isMoc !== best.isMoc ? node.isMoc :
          node.degree > best.degree || (node.degree === best.degree && node.path < best.path))) homeIndex = i;
    });
  }
  const neighbors = outgoing.map((list, i) => [...new Set([...list, ...incoming[i]])]);
  return {
    nodes, edges, nodeIndexByPath, homeIndex, neighbors, outgoing, incoming, categoryCounts,
    clusterCount: countConnectedComponents(neighbors), totalVaultMarkdown: allMd.length,
    daily: latestDaily(nodes, daily)
  };
}
