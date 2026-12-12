type BackgroundMode = "svg" | "deep-field";

export type StarTier = "moc" | "hub" | "important" | "regular" | "orphan";

export interface BlackholeSettings {
  homePath: string;
  mocPattern: string;
  sectorMode: "folder" | "tag";
  excludedFolders: string[];
  dailySource: "auto" | "custom" | "off";
  dailyFolder: string;
  dailyFormat: string;
  enabled: boolean;
  backgroundMode: BackgroundMode;
  backgroundOpacity: number;
  backgroundBrightness: number;
  backgroundBlur: number;
  backgroundScale: number;
  backgroundOffsetX: number;
  backgroundOffsetY: number;
  starBrightness: number;
  nodeGlowIntensity: number;
  nodeSizeMultiplier: number;
  connectionOpacity: number;
  animationIntensity: number;
  autoRotate: boolean;
  colorBySector: boolean;
  reducedMotion: boolean;
  performanceMode: boolean;
  showHud: boolean;
  showOrphans: boolean;
  hideAssetMermaidNotes: boolean;
  useGraphJsonColorGroups: boolean;
  enablePulseOnSelect: boolean;
}

export const DEFAULT_SETTINGS: BlackholeSettings = {
  homePath: "",
  mocPattern: "",
  sectorMode: "folder",
  excludedFolders: [],
  dailySource: "auto",
  dailyFolder: "",
  dailyFormat: "YYYY-MM-DD",
  enabled: true,
  backgroundMode: "svg",
  backgroundOpacity: 0.78,
  backgroundBrightness: 0.88,
  backgroundBlur: 0,
  backgroundScale: 1.04,
  backgroundOffsetX: 68,
  backgroundOffsetY: 62,
  starBrightness: 1.0,
  nodeGlowIntensity: 0.62,
  nodeSizeMultiplier: 1.0,
  connectionOpacity: 0.14,
  animationIntensity: 0.55,
  autoRotate: true,
  colorBySector: false,
  reducedMotion: false,
  performanceMode: false,
  showHud: true,
  showOrphans: false,
  hideAssetMermaidNotes: false,
  useGraphJsonColorGroups: false,
  enablePulseOnSelect: true
};

export const PALETTE = {
  gold: "#E8B978",
  starlightWhite: "#E8EEF5",
  cosmicDust: "#68717F"
} as const;

export interface StarNode {
  path: string;
  title: string;
  searchKey: string;
  mtime: number;
  ctime: number;
  category: string;
  color: string;
  isMoc: boolean;
  backlinks: number;
  outlinks: number;
  degree: number;
  tier: StarTier;
  tags: string[];
  x: number;
  y: number;
  z: number;
  baseRadius: number;
}

export interface ConstellationEdge {
  source: number;
  target: number;
}

export interface VaultGraphData {
  nodes: StarNode[];
  edges: ConstellationEdge[];
  nodeIndexByPath: Map<string, number>;
  homeIndex: number;
  clusterCount: number;
  categoryCounts: Map<string, number>;
  neighbors: number[][];
  outgoing: number[][];
  incoming: number[][];
  daily: StarNode[];
  totalVaultMarkdown: number;
}
