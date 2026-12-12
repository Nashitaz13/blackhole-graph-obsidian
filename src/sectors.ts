import { t } from "./i18n";

const palette = ["#D98C45", "#759DCC", "#CBD8EB", "#6FB8C9", "#7FB596", "#94B3D8", "#D6A96C", "#E8EEF5", "#8B98AB"];

export function sectorLabel(key: string): string {
  if (key === "ALL") return t("all");
  if (key === "root" || key === "other") return t(key);
  const label = key.slice(key.indexOf(":") + 1);
  if (key.startsWith("tag:")) return "#" + label;
  return [t("root"), t("other"), t("all")].includes(label) ? label + "/" : label;
}

export function sectorColor(key: string): string {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length];
}
