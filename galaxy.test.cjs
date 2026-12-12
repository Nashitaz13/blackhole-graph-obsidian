// Run with node --test galaxy.test.cjs from the plugin directory.
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildSync } = require("esbuild");

const bundle = buildSync({
  stdin: { contents: "export * from './src/vaultAnalyzer'; export * from './src/i18n'; export * from './src/types'; export * from './src/sectors'; export * from './src/galaxyScene'; export * from './src/dashboard'; export * from './src/galaxyView'; export {default as Plugin} from './src/main'", resolveDir: __dirname },
  bundle: true, write: false, format: "cjs", external: ["obsidian"]
});
function load(language = "en") {
  const compiled = {};
  new Function("module", "require", bundle.outputFiles[0].text)(compiled, () => ({
    ItemView: class {}, Plugin: class {}, PluginSettingTab: class {}, FuzzySuggestModal: class {},
    moment: require("moment"), getLanguage: () => language, normalizePath: value => value.replace(/\/+/g, "/").replace(/\/$/, "")
  }));
  return compiled.exports;
}
const { GalaxyScene, metrics, excerpt, Plugin, BlackholeGalaxyView, buildVaultGraphData,
  DEFAULT_SETTINGS, sectorLabel, sectorColor, searchKey, dailyOptions, latestDaily, drawIndices } = load();

function fakeApp(paths, resolvedLinks = {}, cache = {}) {
  const files = paths.map(path => ({
    path, basename: path.split("/").pop().slice(0, -3), stat: { mtime: Date.now(), ctime: Date.now() }
  }));
  return {
    vault: { getMarkdownFiles: () => files, configDir: ".config", adapter: { read: async () => "{}" } },
    metadataCache: { getFileCache: file => cache[file.path], resolvedLinks }
  };
}
const graph = (app, settings = {}) => buildVaultGraphData(app, { ...DEFAULT_SETTINGS, ...settings });

function makeContext(t) {
  const noop = () => {};
  const ctx = new Proxy({}, { get: (target, name) =>
    target[name] ?? (name === "createRadialGradient" || name === "createLinearGradient" ? () => ({ addColorStop: noop }) : noop)
  });
  global.document = { createElement: () => ({ getContext: () => ctx }) };
  ctx.measureText = text => ({ width: text.length * 7 });
  t.after(() => delete global.document);
  return ctx;
}

test("projection, depth and picking agree from face-on to edge-on", (t) => {
  const ctx = makeContext(t);
  const nodes = Array.from({ length: 1000 }, (_, i) => ({
    path: i + ".md", category: "Demo", tier: i % 10 ? "regular" : "hub", baseRadius: 2, x: 0, y: 0, z: 0
  }));
  const edges = Array.from({ length: 3600 }, (_, i) => ({ source: i % 1000, target: i * 37 % 1000 }));
  const scene = new GalaxyScene({ nodes, edges, categoryCounts: new Map([["Demo", 1000]]), homeIndex: 0 });
  const mask = nodes.map(() => true);
  const settings = { starBrightness: 1, nodeSizeMultiplier: 1, connectionOpacity: 0.14, reducedMotion: true };
  const draw = () => scene.draw(ctx, 1000, 700, 1, 0, settings, mask, null, null);
  draw();
  const width = () => Math.max(...scene.points.map(p => p.x)) - Math.min(...scene.points.map(p => p.x));
  const full = width();
  assert.ok(full > 500);
  assert.ok(nodes.every(n => Math.abs(n.z) <= (n.tier === "hub" ? 0.025 : 0.15)));
  scene.yaw = Math.PI / 2;
  draw();
  assert.ok(width() < full / 4);
  const sorted = scene.order.map(i => scene.points[i]);
  assert.ok(sorted.every((p, i) => Number.isFinite(p.x + p.y) && (!i || p.depth >= sorted[i - 1].depth)));
  assert.ok(sorted[0].radius < sorted.at(-1).radius);
  assert.equal(scene.pick(500, 364, mask), 0);
  const i = scene.points.findIndex(p => p.y > 500);
  const { x, y } = scene.points[i];
  assert.equal(scene.pick(x, y, mask), i);
  mask[i] = false;
  assert.notEqual(scene.pick(x, y, mask), i);
  nodes[1].x = nodes[1].y = 0;
  nodes[1].z = 0.13;
  draw();
  assert.equal(scene.points[1].radius, 0);
  assert.notEqual(scene.pick(500 + scene.coreSize * 1.16, 364, mask), 1);
});

test("disk follows camera tilt, clips far side before shadow, freezes spin in reduced motion", (t) => {
  const ctx = makeContext(t);
  const scene = new GalaxyScene({ nodes: [{ x: 0, y: 0, z: 0 }], edges: [], categoryCounts: new Map(), homeIndex: 0 });
  const settings = { reducedMotion: true, animationIntensity: 1 };
  const order = [], rotations = [], scales = [];
  ctx.rect = (_, y, w, h) => {
    assert.equal(y, 0);
    assert.ok(h > 0);
    order.push("near clip");
  };
  ctx.drawImage = image => { if (image === scene.core.disk) order.push("disk"); };
  ctx.fill = () => { if (ctx.fillStyle === "#060504") order.push("shadow"); };
  ctx.rotate = angle => rotations.push(angle);
  ctx.scale = (x, y) => { if (x === 1) scales.push(y); };
  const render = (yaw, pitch, time) => {
    scene.yaw = yaw;
    scene.pitch = pitch;
    order.length = rotations.length = scales.length = 0;
    scene.draw(ctx, 1000, 700, 1, time, settings, [true], null, null);
    assert.deepEqual(order, ["disk", "shadow", "near clip", "disk"]);
    assert.equal(scales[0], scales[1]);
    return scales[0];
  };
  assert.equal(render(0, 0, 0), 1);
  assert.ok(Math.abs(render(Math.PI / 4, 0, 0) - Math.SQRT1_2) < 1e-8);
  assert.ok(Math.abs(render(Math.PI / 2, 0, 0)) < 0.04);
  const yaw = 0.8, pitch = -0.45;
  assert.ok(Math.abs(render(yaw, pitch, 0) - Math.cos(yaw) * Math.cos(pitch)) < 1e-8);
  const split = -rotations[1];
  const depth = angle => {
    const p = {};
    scene.project(Math.cos(angle), Math.sin(angle), 0, p);
    return p.depth;
  };
  assert.ok(Math.abs(depth(split)) < 1e-8);
  assert.ok(depth(split + Math.PI / 2) > 0 && depth(split - Math.PI / 2) < 0);
  const initial = rotations.slice();
  render(yaw, pitch, 4);
  assert.deepEqual(rotations, initial);
  settings.reducedMotion = false;
  render(yaw, pitch, 4);
  assert.notEqual(rotations[1], initial[1]);
  assert.ok(render(Math.PI, 0, 0) < 0);
});

test("flight eases, interrupts without snapping and jumps in reduced motion", t => {
  makeContext(t);
  const scene = new GalaxyScene({ nodes: [{ x: 0, y: 0, z: 0 }], edges: [], categoryCounts: new Map(), homeIndex: 0 });
  scene.flyTo(0, 1, 100);
  assert.equal(scene.advanceFlight(100, false), 1);
  assert.ok(scene.advanceFlight(195, false) < 1.1);
  assert.equal(scene.advanceFlight(800, false), 1.9);
  const angle = scene.pitch;
  scene.interrupt();
  assert.ok(!scene.flying && angle > 0 && scene.pitch === angle);
  scene.flyTo(null, 1.9, 900);
  assert.equal(scene.advanceFlight(901, true), 1);
  assert.ok(!scene.flying && !scene.yaw);
  assert.ok(Math.abs(scene.pitch - 77 * Math.PI / 180) < 1e-8);
});

test("note camera fits direct neighbors, restores the original view or eases out after drag", t => {
  const ctx = makeContext(t);
  const nodes = ["A","B","C"].map(path => ({path, title: path, category: "Demo", baseRadius: 2}));
  const scene = new GalaxyScene({ nodes, edges: [], neighbors: [[], [], []], categoryCounts: new Map([["Demo", 3]]), homeIndex: -1 });
  scene.yaw = 0.35;
  scene.pitch = 0.95;
  scene.flyTo(0, 1.15, 0, 1200, 800, [1,2]);
  const zoom = scene.advanceFlight(1400, false);
  scene.draw(ctx, 1200, 800, zoom, 0, { nodeSizeMultiplier: 1 }, [true,true,true], null, 0, 1400);
  assert.ok(scene.points.every(p => p.x >= 44 && p.x <= 776 && p.y >= 64 && p.y <= 736));
  assert.ok(zoom > 1 && zoom <= 2.8 && scene.pitch < 0.95);
  scene.flyTo(1, zoom, 1500, 1200, 800, [0]);
  const mid = scene.advanceFlight(2100, false);
  scene.leaveNote(mid, 2100);
  assert.equal(scene.advanceFlight(2100, false), mid);
  assert.ok(scene.advanceFlight(2480, false) < mid);
  assert.ok(Math.abs(scene.advanceFlight(2860, false) - 1.15) < 1e-8);
  assert.deepEqual([scene.yaw, scene.pitch, scene.anchor.drawer], [0.35, 0.95, 0]);
  scene.flyTo(1, 1.15, 3000);
  const partial = scene.advanceFlight(3700, false);
  scene.interrupt();
  scene.cameraMoved();
  scene.yaw = 1;
  scene.leaveNote(partial, 3800);
  assert.equal(scene.advanceFlight(3801, true), partial * 0.88);
  assert.equal(scene.yaw, 1);
});

test("drawer opens, switches content, closes and can reopen during dismissal", () => {
  const calls = [];
  const drawer = { hidden: true, dataset: {}, removeClass(){}, contains: () => false,
    setAttribute(k,v){ this[k] = v; }, removeAttribute(k){delete this[k];} };
  const view = Object.assign(Object.create(BlackholeGalaxyView.prototype), {
    data: { nodes: [{path:"A"},{path:"B"}] }, scene: {}, inspectorEl: drawer,
    contentEl: {toggleClass(){}, ownerDocument:{}}, showPreview(n, switching){ calls.push([n.path, switching]); }
  });
  for (const i of [0,1,null,0]) {
    view.selectedIdx = i;
    view.renderInspector();
    assert.equal(drawer.inert, i === null);
    assert.equal(drawer.hidden, i === null);
    assert.equal(drawer["aria-hidden"], i === null ? "true" : undefined);
  }
  assert.deepEqual(calls, [["A", false], ["B", true], ["A", false]]);
});

test("OS motion preference stays out of settings and visit saves", async () => {
  const plugin = new Plugin();
  let saved;
  plugin.loadData = async () => ({ reducedMotion: false });
  plugin.saveData = async data => { saved = data; };
  await plugin.loadSettings();
  const view = Object.assign(Object.create(BlackholeGalaxyView.prototype), {
    getSettings: () => plugin.settings, motionQuery: {matches: true}, contentEl: {toggleClass(){}}
  });
  view.syncMotion();
  assert.equal(view.motionSettings.reducedMotion, true);
  plugin.recordVisit();
  assert.equal(saved.reducedMotion, false);
  view.motionQuery.matches = false;
  view.syncMotion();
  assert.equal(view.motionSettings.reducedMotion, false);
});

test("exclusions respect root boundaries, retain ordinary assets and update counts", async () => {
  const helper = "Demo/_assets/example-mermaid.md";
  const note = "Demo/_assets/Topic.md";
  const app = fakeApp([helper, note, "Demo2/A.md", "A/Demo/B.md"], {
    [note]: { [helper]: 2, "Demo2/A.md": 1 }, "Demo2/A.md": { [note]: 1 }
  });
  const all = await graph(app);
  assert.equal(all.nodes.length, 4);
  assert.equal(all.edges.length, 3);
  const hidden = await graph(app, { hideAssetMermaidNotes: true });
  assert.equal(hidden.nodeIndexByPath.has(helper), false);
  assert.equal(hidden.nodes[0].degree, 2);
  assert.equal(metrics(hidden, Date.now()).links.at(-1), 2);
  assert.deepEqual((await graph(app, { excludedFolders: ["Demo"] })).nodes.map(n => n.path), ["Demo2/A.md", "A/Demo/B.md"]);
});

test("CRLF, separators, image embeds, fenced code and callout headers never become summaries", () => {
  const yaml = "\uFEFF---\r\ntags: [demo]\r\n---\r\n";
  const note = yaml + "# Demo\r\n\r\n---\r\n\r\n![pic](a.png)\r\n![[image]]\r\n~~~text\r\nhidden\r\n~~~\r\n> [!abstract] Title\r\n> **Topic** uses [[Demo/Item|examples]].\r\n>\r\n> Next";
  assert.equal(excerpt(note), "Topic uses examples.");
  assert.equal(excerpt(note, yaml.length), "Topic uses examples.");
  assert.equal(excerpt(yaml), "No summary yet");
  assert.equal(excerpt("\uFEFF# Title\r\n\r\nBody"), "Body");
});

test("dashboard uses local days, full graph, directed links and isolated notes", () => {
  const time = ago => new Date(2026, 11, 13 - ago, 12).getTime();
  const nodes = [0, 6, 7, 29, 30].map((age, i) => ({
    path: i ? "n.md" : "Daily Notes/2026-12-13.md", title: "2026-12-13",
    mtime: time(age), ctime: time(age), degree: i < 2 ? 1 : 0, outlinks: i === 0 ? 1 : 0
  }));
  const m = metrics({ nodes, daily: latestDaily(nodes, { folder: "Daily Notes" }), categoryCounts: new Map([["Demo", 5]]) }, time(0));
  assert.deepEqual([m.week, m.orphans, m.updates[0], m.updates[29], m.daily.length], [2, 3, 1, 1, 1]);
  assert.equal(m.updates.reduce((a, b) => a + b), 4);
  assert.equal(m.links[13], 1);
  assert.deepEqual(m.created.slice(-8), [1, 1, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(m.isolated.slice(-8), [1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(m.connected.length, 2);
  assert.equal(metrics({ nodes: [], daily: [], categoryCounts: new Map() }, time(0)).week, 0);
  assert.equal(excerpt("---\r\ntags: [lab]\r\n---\r\n# Title\n\nSee [[A|notes]] and **bold**.\n\nNext"), "See notes and bold.");
});

test("sector visibility reverses in place, restores coordinates, and only fades with reduced motion", t => {
  const ctx = makeContext(t);
  const nodes = [{ path: "Index.md", category: "Demo", baseRadius: 2 }];
  const scene = new GalaxyScene({ nodes, edges: [], categoryCounts: new Map([["Demo", 1]]), homeIndex: -1 });
  const settings = { starBrightness: 1, nodeSizeMultiplier: 1, animationIntensity: 1 };
  const draw = (now, visible) => scene.draw(ctx, 1000, 700, 1, 0, settings, [visible], null, null, now);
  const p = scene.points[0];
  scene.updateLabels([true], 0);
  draw(0, true);
  const { x, y, radius } = p;
  scene.updateLabels([false], 100);
  draw(340, false);
  assert.ok(p.alpha === 0.5 && p.x !== x && p.radius < radius);
  const mid = p.x;
  scene.updateLabels([true], 340);
  draw(340, true);
  assert.equal(p.x, mid);
  draw(960, true);
  assert.deepEqual([p.x, p.y, p.radius, p.alpha], [x, y, radius, 1]);
  settings.reducedMotion = true;
  scene.updateLabels([false], 1000, true);
  draw(1075, false);
  assert.deepEqual([p.x, p.y, p.radius, p.alpha], [x, y, radius, 0.5]);
  draw(1160, false);
  assert.equal(p.radius, 0);
  assert.equal(scene.animating, false);
});

test("selection and core timelines cancel without stale glow or delayed pulse", t => {
  const ctx = makeContext(t);
  const nodes = ["A", "B"].map(path => ({ path, title: path, category: "Demo", baseRadius: 2 }));
  const scene = new GalaxyScene({ nodes, edges: [{ source: 1, target: 0 }], neighbors: [[1], [0]], categoryCounts: new Map([["Demo", 2]]), homeIndex: -1 });
  const settings = { starBrightness: 1, nodeSizeMultiplier: 1, animationIntensity: 1, performanceMode: true };
  const draw = (now, selected) => scene.draw(ctx, 1000, 700, 1, 0, settings, [true,true], null, selected, now);
  let titleAlpha;
  ctx.roundRect = () => { titleAlpha = ctx.globalAlpha; };
  scene.select(0, 10);
  draw(115, 0);
  const partial = titleAlpha;
  scene.select(null, 115);
  assert.equal(scene.retractFrom, 0.3);
  draw(115, null);
  assert.ok(partial > 0 && partial < 1);
  assert.equal(titleAlpha, partial);
  scene.select(1, 150);
  draw(200, 1);
  assert.equal(scene.star, 1);
  assert.equal(scene.retract, false);
  scene.select(null, 205);
  draw(420, null);
  assert.equal(scene.star, null);
  scene.pulseCore(500);
  draw(540, null);
  assert.equal(scene.animating, true);
  scene.interrupt();
  draw(550, null);
  assert.equal(scene.animating, false);
  settings.reducedMotion = true;
  scene.pulseCore(600);
  draw(650, null);
  assert.equal(scene.animating, false);
  scene.select(0, 700);
  const p = scene.points[0];
  const radii = [];
  ctx.arc = (x, y, r) => { if (x === p.x && y === p.y) radii.push(r); };
  draw(800, 0);
  assert.deepEqual(radii, [p.radius, p.radius + 4]);
});

test("empty, single and unlinked vaults show every available note", async () => {
  for (const paths of [[], ["Topic.md"], ["Demo/A.md", "Demo/B.md"]]) {
    const data = await graph(fakeApp(paths));
    const view = Object.assign(Object.create(BlackholeGalaxyView.prototype), {
      data, getSettings: () => DEFAULT_SETTINGS, activeCategory: "ALL",
      selectedIdx: null, hoveredIdx: null, searchQuery: "", tipEl: {}, scene: { updateLabels() {} }, motionSettings: {}
    });
    view.applyFilter();
    assert.deepEqual(view.visibleMask, paths.map(() => true));
    assert.equal(data.homeIndex, paths.length ? 0 : -1);
    view.searchQuery = "absent";
    view.applyFilter();
    assert.ok(!view.visibleMask.some(Boolean));
  }
});

test("one cache pass, explicit core, MOC preference, directed edges and degree fallback", async () => {
  const files = ["README.md", "Hub.md", "A.md", "B.md", "Map.md"];
  const app = fakeApp(files, { "Hub.md": { "Hub.md": 1, "A.md": 3, "B.md": 1 } });
  assert.equal((await graph(app)).homeIndex, 1);
  assert.equal((await graph(app, { mocPattern: "^readme$" })).homeIndex, 0);
  assert.equal((await graph(app, { mocPattern: "[" })).homeIndex, 1);
  let calls = 0;
  app.metadataCache.getFileCache = file => {
    calls++;
    if (file.basename === "Map") return { frontmatter: { type: "MOC" } };
  };
  const data = await graph(app);
  assert.equal(calls, files.length);
  assert.equal(data.homeIndex, 4);
  assert.equal(data.nodes[0].isMoc, false);
  assert.equal(data.edges.length, 2);
  assert.deepEqual(data.neighbors[1], [2, 3]);
  assert.equal((await graph(app, { homePath: "B.md" })).homeIndex, 3);
  assert.equal((await graph(app, { homePath: "Gone.md" })).homeIndex, 4);
});

test("top eight plus Other, reserved names, root and stable layout colors", async () => {
  const paths = ["Note.md", "ALL/A.md", "__proto__/A.md", "constructor/A.md", "Other/A.md", "Root/A.md"];
  const data = await graph(fakeApp(paths));
  assert.equal(new Set([...data.categoryCounts.keys()].map(sectorLabel)).size, paths.length);
  assert.equal(data.categoryCounts.get("root"), 1);
  const many = paths.concat(Array.from({ length: 10 }, (_, i) => "More" + i + "/A.md"), "ALL/Extra.md");
  const full = await graph(fakeApp(many));
  const reversed = await graph(fakeApp(many.reverse()));
  assert.deepEqual([...full.categoryCounts], [...reversed.categoryCounts]);
  assert.deepEqual([...full.categoryCounts][0], ["folder:ALL", 2]);
  assert.equal(full.categoryCounts.size, 9);
  assert.equal(full.categoryCounts.get("other"), 8);
  for (const key of full.categoryCounts.keys()) assert.match(sectorColor(key), /^#[a-f0-9]{6}$/i);
  assert.deepEqual(metrics(full, Date.now()).groups, [...full.categoryCounts]);
});

test("tag segments, explicit #moc, folder fallback and canonical Unicode search", async () => {
  const path = "Demo/Cafe\u0301.md";
  const data = await graph(fakeApp([path, "Garden/A.md", "B.md"], {}, {
    [path]: { frontmatter: { tags: ["  #Art/Ink ", "moc"] } },
    "B.md": { tags: [{tag: "#moc"}] }
  }), { sectorMode: "tag" });
  assert.deepEqual(data.nodes.map(n => n.category), ["tag:art", "folder:Garden", "tag:moc"]);
  assert.ok(data.nodes[0].isMoc && data.nodes[2].isMoc);
  assert.equal(data.nodes[0].path, path);
  const view = Object.create(BlackholeGalaxyView.prototype);
  assert.ok(view.matchesSearch(data.nodes[0], searchKey("CAFÉ")));
  assert.ok(view.matchesSearch(data.nodes[0], "#art"));
});

test("custom config directory and malformed graph groups", async () => {
  const app = fakeApp(["Demo/A.md", "B.md"], { "Demo/A.md": { "B.md": 1 } });
  app.vault.adapter.read = async path => {
    assert.equal(path, ".config/graph.json");
    return JSON.stringify({ colorGroups: [null, { query: 5 }, { query: "file:A", color: { rgb: "1" } },
      { query: 'path:"Demo"', color: { rgb: 0x123456 } }] });
  };
  const data = await graph(app, { useGraphJsonColorGroups: true, dailySource: "off" });
  assert.equal(data.nodes[0].color, "#123456");
});

test("daily source discovery, strict dates, custom folders and parsed order", async () => {
  const app = fakeApp([]);
  const options = { folder: "Journal", format: "DD-MM-YYYY" };
  const nodes = ["31-01-2026", "30-02-2026", "01-02-2026", "1-02-2026"].map(name => ({ path: "Journal/" + name + ".md" }));
  app.vault.adapter.read = async path => {
    assert.equal(path, ".config/daily-notes.json");
    return JSON.stringify(options);
  };
  assert.deepEqual(await dailyOptions(app, DEFAULT_SETTINGS), options);
  assert.deepEqual(latestDaily(nodes, options), [nodes[2], nodes[0]]);
  app.internalPlugins = { plugins: { "daily-notes": { enabled: true, instance: { options: { folder: "Log" } } } } };
  assert.deepEqual(await dailyOptions(app, DEFAULT_SETTINGS), { folder: "Log" });
  app.internalPlugins.plugins["daily-notes"].enabled = false;
  app.plugins = { plugins: { "periodic-notes": { settings: { daily: options } } } };
  assert.deepEqual(await dailyOptions(app, DEFAULT_SETTINGS), options);
  assert.equal(await dailyOptions(app, { dailySource: "off" }), null);
  const nested = { path: "2026/02/2026-02-01.md" };
  assert.deepEqual(latestDaily([nested], await dailyOptions(app, { dailySource: "custom", dailyFolder: "", dailyFormat: "YYYY/MM/YYYY-MM-DD" })), [nested]);
});

test("English default, Vietnamese language and locale fallback", () => {
  assert.equal(load("fr").t("dashboard"), "Dashboard");
  assert.equal(load("vi").t("dashboard"), "Tổng quan");
  assert.equal(load("vi").sectorLabel("root"), "Gốc");
  assert.equal(load("vi").number(10000), "10.000");
  assert.equal(load("").locale, "en");
});

test("large graphs retain focus, its neighbors and full search data with a bounded draw list", async t => {
  const ctx = makeContext(t);
  const paths = Array.from({ length: 5100 }, (_, i) => "Demo/" + i + ".md");
  const app = fakeApp(paths, Object.fromEntries(paths.map((p, i) => [p, {
    [paths[(i + 1) % paths.length]]: 1, [paths[(i + 2) % paths.length]]: 1
  }])));
  const data = await graph(app);
  const mask = paths.map(() => true);
  const chosen = drawIndices(data, mask, 5090);
  assert.equal(chosen.length, 2000);
  for (const i of [5090, ...data.neighbors[5090]]) assert.ok(chosen.includes(i));
  const scene = new GalaxyScene(data);
  let rectangles = 0;
  const legacyContext = new Proxy(ctx, { get: (target, key) => key === "roundRect" ? undefined : target[key] });
  ctx.rect = () => rectangles++;
  scene.draw(legacyContext, 1000, 700, 1, 0, DEFAULT_SETTINGS, mask, null, 5090);
  assert.ok(rectangles > 0);
  assert.equal(scene.order.length, 2000);
  assert.equal(data.nodes.length, 5100);
  let lines = 0;
  ctx.lineTo = () => lines++;
  scene.drawLinks(ctx, mask, null, DEFAULT_SETTINGS, 0, false, 0, 0, 0);
  assert.ok(lines > 0 && lines <= 3000);
  mask[data.homeIndex] = false;
  assert.notEqual(scene.pick(500, 364, mask), data.homeIndex);
});

async function pluginFixture(t) {
  const plugin = new Plugin();
  const events = {};
  const on = (name, fn) => { events[name] = fn; };
  global.window = { matchMedia: () => ({ addEventListener() {} }), setTimeout, clearTimeout };
  global.document = {};
  t.after(() => { delete global.window; delete global.document; });
  const app = plugin.app = fakeApp(["Demo/Topic.md"]);
  app.metadataCache.on = app.vault.on = on;
  app.workspace = { on, onLayoutReady: fn => on("ready", fn), getLeavesOfType: () => [], iterateAllLeaves() {} };
  plugin.loadData = async () => ({ homePath: "Demo/Topic.md" });
  plugin.saveData = async () => {};
  for (const key of ["registerView", "addRibbonIcon", "addCommand", "addSettingTab", "registerEvent", "registerDomEvent", "register"]) {
    plugin[key] = () => {};
  }
  await plugin.onload();
  return { plugin, events, app };
}

test("lazy startup, shared build, rename tracking and unload during config read", async t => {
  const { plugin, events, app } = await pluginFixture(t);
  let reads = 0, finish;
  app.vault.adapter.read = () => { reads++; return new Promise(resolve => { finish = resolve; }); };
  events.ready();
  events.resolved();
  await new Promise(resolve => setTimeout(resolve, 390));
  assert.equal(reads, 0);
  events.rename({path: "New"}, "Demo");
  assert.equal(plugin.settings.homePath, "New/Topic.md");
  events.rename({path: "New/Item.md"}, "New/Topic.md");
  assert.equal(plugin.settings.homePath, "New/Item.md");
  await new Promise(setImmediate);
  app.workspace.getLeavesOfType = type => type === "graph" ? [{}] : [];
  events["layout-change"]();
  events["layout-change"]();
  assert.equal(reads, 1);
  const log = [];
  plugin.nativeEnhancer = { destroyAll: () => log.push("destroy"), syncAllLeaves: () => log.push("sync") };
  plugin.onunload();
  finish("{}");
  await new Promise(setImmediate);
  assert.equal(plugin.graphData, null);
  assert.deepEqual(log, ["destroy"]);
});

test("save completion cannot recreate overlays after unload", async t => {
  const { plugin, events } = await pluginFixture(t);
  events.ready();
  let finish;
  plugin.saveData = () => new Promise(resolve => { finish = resolve; });
  const pending = plugin.saveSettings(true);
  plugin.nativeEnhancer = { destroyAll() {}, syncAllLeaves() { assert.fail("late sync"); } };
  plugin.onunload();
  finish();
  await pending;
});

test("layout ready and metadata resolution share one lazy startup pass", async t => {
  const { plugin, events, app } = await pluginFixture(t);
  let scans = 0;
  app.workspace.getLeavesOfType = type => type === "graph" ? [{}] : [];
  app.metadataCache.getFileCache = () => { scans++; };
  events.ready();
  events.resolved();
  events["layout-change"]();
  await new Promise(resolve => setTimeout(resolve, 390));
  assert.equal(scans, 1);
  assert.equal(plugin.graphData.nodes.length, 1);
  plugin.onunload();
});

test("unload during layout-ready rebuild discards the pending index", async t => {
  const { plugin, events, app } = await pluginFixture(t);
  app.workspace.getLeavesOfType = type => type === "graph" ? [{}] : [];
  let finish;
  app.vault.adapter.read = () => new Promise(resolve => { finish = resolve; });
  events.ready();
  await new Promise(resolve => setTimeout(resolve, 390));
  plugin.onunload();
  plugin.nativeEnhancer.syncAllLeaves = () => assert.fail("late overlay");
  finish("{}");
  await new Promise(setImmediate);
  assert.equal(plugin.graphData, null);
});

test("settings tolerate unknown backgrounds, invalid types and stale options", async () => {
  const plugin = new Plugin();
  plugin.loadData = async () => ({ backgroundMode: "legacy", sectorMode: 42, homePath: null,
    excludedFolders: [null, "Demo", 3], showOrphans: "false", dailySource: "unknown", unused: true });
  await plugin.loadSettings();
  assert.equal(plugin.settings.backgroundMode, "svg");
  assert.equal(plugin.settings.homePath, "");
  assert.equal(plugin.settings.sectorMode, "folder");
  assert.equal(plugin.settings.dailySource, "auto");
  assert.equal(plugin.settings.showOrphans, false);
  assert.deepEqual(plugin.settings.excludedFolders, ["Demo"]);
  assert.equal(plugin.settings.unused, undefined);
});
