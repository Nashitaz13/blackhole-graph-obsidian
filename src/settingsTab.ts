import { App, Notice, FuzzySuggestModal, PluginSettingTab, Setting, TFolder } from "obsidian";
import type BlackholeGraphPlugin from "./main";
import { DEFAULT_SETTINGS, type BlackholeSettings } from "./types";
import { mocPattern } from "./vaultAnalyzer";
import { t, type Message } from "./i18n";

class PathPicker extends FuzzySuggestModal<string> {
  constructor(app: App, private folders: boolean, private choose: (path: string) => void) {
    super(app);
    this.setPlaceholder(t(folders ? "chooseFolder" : "chooseNote"));
  }
  getItems(): string[] {
    const files = this.folders
      ? this.app.vault.getAllLoadedFiles().filter(f => f instanceof TFolder && !f.isRoot())
      : this.app.vault.getMarkdownFiles();
    return files.map(f => f.path);
  }
  getItemText(path: string): string { return path; }
  onChooseItem(path: string): void { this.choose(path); }
}

type Keys<T> = { [K in keyof BlackholeSettings]: BlackholeSettings[K] extends T ? K : never }[keyof BlackholeSettings];

export class BlackholeSettingTab extends PluginSettingTab {
  constructor(app: App, private owner: BlackholeGraphPlugin) { super(app, owner); }

  display(): void {
    const root = this.containerEl;
    root.empty();
    const s = this.owner.settings;
    const row = (key: Message) => new Setting(root).setName(t(key));
    const heading = (key: Message) => row(key).setHeading();
    const save = (rebuild = false, redraw = false) => {
      if (redraw) this.display();
      void this.owner.saveSettings(rebuild);
    };
    const toggle = (key: Keys<boolean>, rebuild = false, hint?: Message) => {
      const item = row(key);
      if (hint) item.setDesc(t(hint));
      item.addToggle(control => control.setValue(s[key]).onChange(value => {
        s[key] = value;
        save(rebuild);
      }));
    };
    const slider = (key: Keys<number>, min: number, max: number, step: number) => {
      row(key).addSlider(control => control.setLimits(min, max, step).setValue(s[key]).setDynamicTooltip()
        .onChange(value => { s[key] = value; save(); }));
    };
    const picker = (key: "homePath" | "dailyFolder" | "excludedFolders") => {
      const excluded = key === "excludedFolders";
      const item = row(key);
      if (!excluded) {
        item.setDesc(s[key] || t(key === "homePath" ? "homeHint" : "root"));
        if (s[key]) item.addButton(b => b.setButtonText(t(key === "homePath" ? "automatic" : "root"))
          .onClick(() => { s[key] = ""; save(true, true); }));
      }
      item.addButton(b => b.setButtonText(t("choose")).onClick(() => {
        new PathPicker(this.app, key !== "homePath", path => {
          if (excluded) s.excludedFolders = [...new Set([...s.excludedFolders, path])];
          else s[key] = path;
          save(true, true);
        }).open();
      }));
    };

    toggle("enabled");
    toggle("showHud");
    heading("scope");
    picker("homePath");
    row("mocPattern").setDesc(t("patternHint")).addText(input => {
      input.setValue(s.mocPattern);
      input.inputEl.addEventListener("change", () => {
        const value = input.getValue();
        if (value && !mocPattern(value)) {
          input.setValue(s.mocPattern);
          new Notice(t("invalidPattern"));
          return;
        }
        s.mocPattern = value;
        save(true);
      });
    });
    row("sectorMode").addDropdown(d => d.addOption("folder", t("folder")).addOption("tag", t("tag"))
      .setValue(s.sectorMode).onChange(v => { s.sectorMode = v === "tag" ? "tag" : "folder"; save(true); }));
    toggle("showOrphans");
    toggle("hideAssetMermaidNotes", true);
    picker("excludedFolders");
    for (const folder of s.excludedFolders) {
      new Setting(root).setName(folder).addButton(b => b.setButtonText(t("remove")).onClick(() => {
        s.excludedFolders = s.excludedFolders.filter(path => path !== folder);
        save(true, true);
      }));
    }

    heading("journal");
    row("dailySource").addDropdown(d => d.addOption("auto", t("automatic")).addOption("custom", t("custom"))
      .addOption("off", t("off")).setValue(s.dailySource).onChange(v => {
        s.dailySource = v === "off" || v === "custom" ? v : "auto";
        save(true, true);
      }));
    if (s.dailySource === "custom") {
      picker("dailyFolder");
      row("dailyFormat").addText(input => {
        input.setValue(s.dailyFormat).setPlaceholder("YYYY-MM-DD");
        input.inputEl.addEventListener("change", () => {
          s.dailyFormat = input.getValue().trim() || DEFAULT_SETTINGS.dailyFormat;
          save(true);
        });
      });
    }

    heading("background");
    row("backgroundMode").addDropdown(d => d.addOption("svg", t("svg")).addOption("deep-field", t("deep"))
      .setValue(s.backgroundMode).onChange(v => { s.backgroundMode = v === "deep-field" ? v : "svg"; save(); }));
    slider("backgroundOpacity", 0.1, 1, 0.02);
    slider("backgroundBrightness", 0.3, 1.3, 0.02);
    slider("backgroundBlur", 0, 12, 0.5);
    slider("backgroundScale", 0.85, 1.4, 0.01);
    slider("backgroundOffsetX", 10, 90, 1);
    slider("backgroundOffsetY", 10, 90, 1);

    heading("stars");
    toggle("colorBySector");
    toggle("useGraphJsonColorGroups", true);
    slider("starBrightness", 0.4, 1.4, 0.05);
    slider("nodeGlowIntensity", 0, 1.2, 0.05);
    slider("nodeSizeMultiplier", 0.6, 1.8, 0.05);
    slider("connectionOpacity", 0.05, 0.85, 0.01);

    heading("performance");
    toggle("autoRotate");
    slider("animationIntensity", 0, 1.2, 0.05);
    toggle("enablePulseOnSelect");
    toggle("reducedMotion", false, "reduceHint");
    toggle("performanceMode", false, "performanceHint");
    row("restore").addButton(b => b.setButtonText(t("restore")).setWarning().onClick(() => {
      this.owner.settings = { ...DEFAULT_SETTINGS };
      save(true, true);
    }));
  }
}
