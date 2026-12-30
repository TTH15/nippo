import { beforeEach, describe, expect, it, vi } from "vitest";

// 端末のファイルの代用。document は「アプリの更新で変わるパス」を再現するために差し替えられる。
const disk = vi.hoisted(() => ({ root: "file:///old", files: new Map<string, string>() }));
vi.mock("expo", () => ({ uuid: { v4: () => "id" } }));
vi.mock("expo-file-system", () => {
  const join = (parts: unknown[]) => parts.map(p => typeof p === "string" ? p : (p as { path: string }).path).join("/");
  class File {
    path: string;
    constructor(...parts: unknown[]) { this.path = join(parts).replace(disk.root, "@"); }
    get uri() { return this.path.replace("@", disk.root); }
    get name() { return this.path.split("/").pop()!; }
    get exists() { return disk.files.has(this.path); }
    create() { disk.files.set(this.path, ""); }
    write(text: string) { disk.files.set(this.path, text); }
    async text() { return disk.files.get(this.path)!; }
    async base64() { return disk.files.get(this.path)!; }
    delete() { disk.files.delete(this.path); }
    async move(to: File) { disk.files.set(to.path, disk.files.get(this.path)!); disk.files.delete(this.path); this.path = to.path; }
  }
  class Directory {
    path: string;
    constructor(...parts: unknown[]) { this.path = join(parts); }
    get uri() { return this.path.replace("@", disk.root); }
    create() {}
    list() { return [...disk.files.keys()].filter(f => f.startsWith(`${this.path}/`)).map(f => new File(f)); }
  }
  return { File, Directory, Paths: { document: { path: "@" } } };
});
const { keepPhoto, storage } = await import("../src/device/storage");
const saved = (uri: string) => ({ outbox: [{ input: { photos: [{ angle: "front", uri }] } }], drafts: null }) as unknown as Parameters<typeof storage.save>[0];

beforeEach(() => { disk.root = "file:///old"; disk.files.clear(); vi.useFakeTimers({ now: 1_000_000_000_000 }); });

describe("端末への保存", () => {
  it("アプリの更新で保存場所が変わっても、写真をたどれる", async () => {
    disk.files.set("file:///tmp/a.jpg", "photo");
    const uri = await keepPhoto("file:///tmp/a.jpg");
    expect(uri).toBe("file:///old/base/photos/1000000000000-id.jpg");
    await storage.save(saved(uri));
    disk.root = "file:///new";
    expect((await storage.load())!.outbox[0].input.photos[0].uri).toBe("file:///new/base/photos/1000000000000-id.jpg");
  });
  it("使っていない古い写真だけを片付ける", async () => {
    for (const n of ["1000000000000-used", "1000000000000-old", "1000000650000-new"]) disk.files.set(`@/base/photos/${n}.jpg`, "x");
    vi.setSystemTime(1_000_000_660_000);
    await storage.save(saved("file:///old/base/photos/1000000000000-used.jpg"));
    expect([...disk.files.keys()].filter(f => f.includes("photos")).map(f => f.split("-").pop())).toEqual(["used.jpg", "new.jpg"]);
  });
  it("壊れた内容は消さずに別名で残す", async () => {
    disk.files.set("@/base/state.json", "{");
    await expect(storage.load()).rejects.toThrow();
    expect(disk.files.get("@/base/state-1000000000000.broken.json")).toBe("{");
    expect(await storage.load()).toBeNull();
  });
});
