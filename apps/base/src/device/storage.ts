import { Directory, File, Paths } from "expo-file-system";
import { uuid } from "expo";
import type { BasePlatform, Saved } from "../platform";

// 未送信・入力中の受渡しと、その写真。アプリの更新で保存場所のパスが変わるため、写真は名前だけを書き残す。
const root = new Directory(Paths.document, "base"), photos = new Directory(root, "photos");
const state = () => new File(root, "state.json");
const MARK = "base-photo://";
/** 撮った直後の、まだ入力に入っていない写真を片付けない。 */
const KEEP_MS = 10 * 60_000;
const prepare = () => photos.create({ intermediates: true, idempotent: true });
const folder = () => photos.uri.endsWith("/") ? photos.uri : `${photos.uri}/`;

/** カメラが一時的に置いた写真を、送信が済むまで残る場所へ移す。 */
export async function keepPhoto(uri: string): Promise<string> {
  prepare();
  const file = new File(photos, `${Date.now()}-${uuid.v4()}.jpg`);
  await new File(uri).move(file);
  return folder() + file.name;
}
export const readPhoto = (uri: string) => new File(uri).base64();

function clean(text: string) {
  for (const item of photos.list()) {
    if (item instanceof File && !text.includes(item.name) && Date.now() - Number(item.name.split("-")[0]) > KEEP_MS) item.delete();
  }
}

export const storage: BasePlatform["storage"] = {
  async load() {
    prepare();
    const file = state();
    if (!file.exists) return null;
    const text = await file.text();
    try { return JSON.parse(text.replaceAll(MARK, folder())) as Saved; }
    catch (e) {
      // 読めなくても消さない。別名で残して、新しく始める
      await file.move(new File(root, `state-${Date.now()}.broken.json`));
      throw e;
    }
  },
  async save(saved) {
    prepare();
    const text = JSON.stringify(saved).replaceAll(folder(), MARK);
    // 書いている途中で閉じられても、前の内容が残るようにする
    const next = new File(root, "state.next.json");
    next.create({ overwrite: true });
    next.write(text);
    await next.move(state(), { overwrite: true });
    try { clean(text); } catch { /* 次の保存で片付ける */ }
  },
};
