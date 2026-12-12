import { t, locale, countLabel, number } from "./i18n";
import { sectorLabel } from "./sectors";
import type { StarNode, VaultGraphData } from "./types";

function day(time: number): number {
  const d = new Date(time);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
}

export function metrics(data: VaultGraphData, now: number) {
  const today = day(now);
  const updates = Array<number>(30).fill(0);
  const created = Array<number>(14).fill(0);
  const links = Array<number>(14).fill(0);
  const isolated = Array<number>(14).fill(0);
  let orphans = 0;
  for (const n of data.nodes) {
    const age = today - day(n.mtime);
    const life = today - day(n.ctime);
    if (!n.degree) orphans++;
    if (age >= 0 && age < 30) updates[29 - age]++;
    if (life >= 0 && life < 14) created[13 - life]++;
    if (age >= 0 && age < 14) {
      links[13 - age] += n.outlinks;
      if (!n.degree) isolated[13 - age]++;
    }
  }
  const recent = [...data.nodes].sort((a, b) => b.mtime - a.mtime);
  const daily = data.daily;
  const connected = data.nodes.filter(n => n.degree).sort((a, b) => b.degree - a.degree);
  const groups = [...data.categoryCounts];
  return { updates, created, links, isolated, orphans, week: updates.slice(-7).reduce((a, b) => a + b),
    recent: recent.slice(0, 5), daily, connected: connected.slice(0, 7), groups };
}

export function excerpt(text: string, contentStart?: number): string {
  const body = (contentStart ? text.slice(contentStart) : text.replace(/^\uFEFF/, "").replace(
    /^---[ \t]*\r?\n(?:[\s\S]*?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, ""))
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, "")
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm, "")
    .replace(/^[ \t]*(?:#{1,6}[ \t]+.*|\[![^\]]+\].*|(?:-{3,}|\*{3,}|_{3,})[ \t]*)$/gm, "")
    .replace(/<!--[^]*?-->|%%[^]*?%%/g, "");
  for (const paragraph of body.split(/\r?\n\s*\r?\n/)) {
    const plain = paragraph
      .replace(/!\[\[[^\]]+\]\]|!\[[^\]]*\]\([^)]+\)/g, "")
      .replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_, path, alias) => alias || path.split("/").pop())
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^\s*(?:[-+*>]|\d+\.)\s+/gm, "")
      .replace(/<[^>]+>|[*`~]|_{2,}|={2,}/g, "").replace(/\s+/g, " ").trim();
    if (plain.length > 2) return plain.length > 380 ? Array.from(plain).slice(0, 377).join("") + "…" : plain;
  }
  return t("noSummary");
}

export function renderDashboard(root: HTMLElement, data: VaultGraphData, select: (node: StarNode) => void,
    fly: (name: string, row: HTMLElement) => void, previous: number): void {
  const now = Date.now();
  const m = metrics(data, now);
  const date = (ago: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() - ago);
    return d.toLocaleDateString(locale, { day: "2-digit", month: "2-digit" });
  };
  const bars = (parent: HTMLElement, values: number[], label: string) => {
    const plot = parent.createDiv({ cls: "ig-bars", attr: { role: "img", "aria-label": label, title: label } });
    const max = Math.max(1, ...values);
    values.forEach((value, i) => {
      const desc = date(values.length - i - 1) + " · " + number(value);
      const bar = plot.createSpan({ attr: { title: desc } });
      bar.style.height = (value / max) * 100 + "%";
    });
  };
  const cards = root.createDiv({ cls: "ig-metrics" });
  const card = (name: string, value: number, values: number[], label: string) => {
    const box = cards.createDiv({ cls: "ig-metric" });
    box.createSpan({ text: name });
    box.createEl("strong", { text: number(value) });
    bars(box, values, t("days", label));
  };
  card(t("notes"), data.nodes.length, m.created, t("created"));
  card(t("links"), data.edges.length, m.links, t("bySource"));
  card(t("week"), m.week, m.updates.slice(-14), t("byEdit"));
  card(t("orphans"), m.orphans, m.isolated, t("orphanEdit"));

  const grid = root.createDiv({ cls: "ig-charts" });
  const section = (parent: HTMLElement, title: string, hint: string) => {
    const el = parent.createEl("section");
    el.createEl("h3", { text: title });
    if (hint) el.createEl("small", { text: hint });
    return el;
  };
  const chart = section(grid, t("activity"), t("lastMonth"));
  const peak = Math.max(...m.updates);
  chart.createDiv({ cls: "ig-peak", text: peak ? t("peak", countLabel(peak, "note")) : t("noChanges") });
  bars(chart, m.updates, m.updates.map((n, i) => date(29 - i) + " · " + number(n)).join(", "));
  const axis = chart.createDiv({ cls: "ig-axis" });
  for (const ago of [29, 14, 0]) axis.createSpan({ text: date(ago) });
  const groups = section(grid, t("bySector"), t("fly"));
  const top = section(grid, t("top"), t("totalLinks"));
  const row = (el: HTMLElement, title: string, count: number, max: number, action: (row: HTMLElement) => void) => {
    const button = el.createEl("button", { cls: "ig-rank", attr: { title } });
    button.createSpan({ text: title });
    button.createEl("b", { text: number(count) });
    button.createDiv().style.width = 100 * count / max + "%";
    button.addEventListener("click", () => action(button));
  };
  const largest = Math.max(1, ...data.categoryCounts.values());
  for (const [name, count] of m.groups) row(groups, sectorLabel(name), count, largest, button => fly(name, button));
  for (const n of m.connected) row(top, n.title, n.degree, m.connected[0].degree, () => select(n));
  if (!m.groups.length) groups.createEl("p", { text: t("noNotes") });
  if (!m.connected.length) top.createEl("p", { text: t("noLinks") });

  const lists = root.createDiv({ cls: "ig-activity" });
  const changes = previous ? data.nodes.filter(n => n.mtime > previous).length : 0;
  const recent = section(lists, t("recent"), previous ? t("since", changes) : "");
  const daily = m.daily.length ? section(lists, t("daily"), "") : null;
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [parent, items] of [[recent, m.recent], [daily, m.daily]] as const) {
    if (!parent) continue;
    if (!items.length) parent.createEl("p", { text: t("noNotes") });
    for (const n of items) {
      const minutes = Math.round((n.mtime - now) / 60000);
      const time = minutes === 0 ? t("now") : Math.abs(minutes) < 60 ? relative.format(minutes, "minute") :
        Math.abs(minutes) < 1440 ? relative.format(Math.round(minutes / 60), "hour") :
        relative.format(Math.round(minutes / 1440), "day");
      const button = parent.createEl("button", { cls: "ig-activity-row", attr: { title: n.path } });
      button.createSpan({ text: n.title });
      button.createEl("small", { text: parent === daily ? t("updated", time) : time });
      button.addEventListener("click", () => select(n));
    }
  }
}
