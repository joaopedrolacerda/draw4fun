import type { DriveLike, ItemChange, RemoteItem, SentFile } from '../lib/drive/api';

/** Drive em memória, compartilhado pelos "aparelhos" do teste. */
export class FakeDrive implements DriveLike {
  root: string | null = null;
  items = new Map<string, RemoteItem & { content: string }>();
  calls: string[] = [];
  failNext: Error | null = null;
  private clock = 0;

  private check(call: string): void {
    this.calls.push(call);
    const e = this.failNext;
    this.failNext = null;
    if (e) throw e;
  }
  private get(id: string) {
    const item = this.items.get(id);
    if (!item) throw new Error('não existe');
    return item;
  }
  put(item: Partial<RemoteItem> & { content?: string }): string {
    const n = ++this.clock;
    const id = item.id ?? `d${n}`;
    this.items.set(id, {
      kind: 'board', appId: null, name: '', parent: this.root, trashed: false, hash: `h${n}`, modified: n, created: n, content: '', ...item, id,
    });
    return id;
  }
  /** Conteúdo novo posto por fora. */
  write(id: string, content: string): SentFile {
    const n = ++this.clock;
    Object.assign(this.get(id), { content, hash: `h${n}`, modified: n });
    return { id, hash: `h${n}` };
  }
  boards() {
    return [...this.items.values()].filter((i) => i.kind === 'board');
  }

  async findFolder() {
    this.check('findFolder');
    return this.root;
  }
  async createFolder() {
    this.check('createFolder');
    return (this.root = 'raiz');
  }
  async list() {
    this.check('list');
    return [...this.items.values()].map(({ content: _, ...item }) => ({ ...item }));
  }
  async inspect(id: string) {
    this.check('inspect');
    const i = this.items.get(id);
    return i ? { hash: i.hash, trashed: i.trashed } : null;
  }
  async download(id: string) {
    this.check('download');
    return this.get(id).content;
  }
  async createWorkspace(root: string, name: string, appId: string) {
    this.check('createWorkspace');
    return this.put({ kind: 'workspace', parent: root, name, appId, hash: '' });
  }
  async createBoard(parent: string, name: string, appId: string, content: string): Promise<SentFile> {
    this.check('createBoard');
    const id = this.put({ parent, name, appId, content });
    return { id, hash: this.get(id).hash };
  }
  async updateContent(id: string, json: string): Promise<SentFile> {
    this.check('updateContent');
    return this.write(id, json);
  }
  async change(id: string, c: ItemChange) {
    this.check('change');
    const item = this.get(id);
    Object.assign(item, { name: c.name, appId: c.appId, trashed: c.trashed, parent: c.parent ?? item.parent });
  }
}
