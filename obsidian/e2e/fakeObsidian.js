// Imitação mínima da API do Obsidian, para rodar o main.js de verdade num navegador.
// Imita só o que o plugin usa; o comportamento segue o obsidian.d.ts (leitura, gravação, escopo).
(() => {
  const el = (parent, tag, o = {}) => {
    const n = document.createElement(tag);
    if (o.cls) n.className = o.cls;
    if (o.text) n.textContent = o.text;
    parent.append(n);
    return n;
  };
  HTMLElement.prototype.empty = function () { this.replaceChildren(); };
  HTMLElement.prototype.createDiv = function (o) { return el(this, 'div', o); };
  HTMLElement.prototype.createEl = function (t, o) { return el(this, t, o); };
  HTMLElement.prototype.onWindowMigrated = () => () => {};

  class Scope {
    constructor(parent) { this.parent = parent; this.all = []; }
    register(_m, _k, fn) { this.all.push(fn); }
    handle(e) {
      for (const fn of this.all) if (fn(e) === false) { e.preventDefault(); e.stopPropagation(); return; }
      this.parent?.handle(e);
    }
  }
  const files = new Map();
  const writes = [];
  const app = {
    scope: new Scope(),
    vault: {
      getAbstractFileByPath: (p) => (files.has(p) ? { path: p } : null),
      create: async (p, data) => { files.set(p, data); return { path: p }; },
    },
    fileManager: { getNewFileParent: () => ({ path: '/' }) },
    workspace: {
      active: null, handlers: {},
      on(name, fn) { this.handlers[name] = fn; return {}; },
      getActiveFile: () => null,
      getActiveViewOfType: (T) => (app.workspace.active instanceof T ? app.workspace.active : null),
      getLeavesOfType: () => views.map((view) => ({ view })),
      getLeaf: () => ({ openFile: (f) => fake.open(f.path) }),
    },
  };
  class TextFileView {
    constructor() {
      this.app = app;
      this.containerEl = el(document.body, 'div', { cls: 'workspace-leaf-content' });
      this.containerEl.dataset.type = 'draw4fun';
      this.contentEl = el(this.containerEl, 'div', { cls: 'view-content' });
      this.requestSave = () => { clearTimeout(this.t); this.t = setTimeout(() => void this.save(), 100); };
      this.containerEl.addEventListener('pointerdown', () => (app.workspace.active = this), true);
    }
    register() {}
    async onOpen() {}
    async onLoadFile(file) { this.file = file; this.data = files.get(file.path); this.setViewData(this.data, true); }
    async onUnloadFile() { await this.save(true); }
    async save(clear) {
      clearTimeout(this.t);
      const data = this.getViewData();
      const path = this.file.path;
      if (clear) this.clear();
      if (data === this.data) return;
      this.data = data;
      files.set(path, data);
      writes.push(path);
      if (!clear) this.setViewData(data, false);
    }
  }
  const views = [];
  let factory;
  class Plugin {
    constructor() { this.app = app; }
    registerView(_t, f) { factory = f; }
    registerExtensions() {}
    addRibbonIcon(_i, _t, fn) { fake.ribbon = fn; }
    addCommand() {}
    registerEvent() {}
  }
  const fake = (window.fake = {
    files, writes, app, views,
    async open(path) {
      const view = factory({});
      views.push(view);
      app.workspace.active = view;
      await view.onOpen();
      await view.onLoadFile({ path });
      return view;
    },
    external(i, data) { files.set(views[i].file.path, data); views[i].data = data; views[i].setViewData(data, false); },
  });
  addEventListener('keydown', (e) => (app.workspace.active?.scope ?? app.scope).handle(e), true);
  window.require = (id) => {
    if (id !== 'obsidian') throw new Error(`require inesperado: ${id}`);
    return { Plugin, TextFileView, Scope, Notice: class {}, TFolder: class {}, normalizePath: (p) => p };
  };
  window.module = { exports: {} };
  window.exports = window.module.exports;
})();
