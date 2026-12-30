// ナンバーの文字を1字ずつ書き出し、アプリ側（vehicle-plate.ts）で登録番号に合わせて並べる。
// 字形はWebのSVG、配置はWebの plateModel.ts と同じ。最後にWebの描画結果と突き合わせ、ずれたら失敗させる。
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import sharp from 'sharp';
const root = process.cwd(), cache = path.join(root, 'node_modules/.cache/hakotora-plate'), assets = path.join(root, 'apps/mobile/ui-preview/scene/assets');
await mkdir(cache, { recursive: true });
const layout = JSON.parse(await readFile('apps/web/src/lib/vehiclePlateLayout.json', 'utf8')), px = value => value * 512 / layout.referenceWidth;
if (JSON.stringify(layout) !== JSON.stringify(JSON.parse(await readFile('apps/mobile/src/components/plate-assets/layout.json', 'utf8')))) throw new Error('Webとmobileのナンバー配置が違う。prepare-mobile-plate-glyphs.mjs を実行する');
const folders = { kanji: ['kanji', /^kanji_((?:.+_)?.)\.svg$/u, layout.top.glyphHeight], classification: ['classification_numbers', /^classification_(.)\.svg$/u, layout.top.glyphHeight], hiragana: ['hiragana', /^(.)\.svg$/u, layout.bottom.kanaHeight], serial: ['serial_numbers', /^serial_numbers_(.)\.svg$/u, layout.bottom.serialHeight] };
const glyphs = {}, chunks = []; let offset = 0;
for (const [category, [folder, pattern, size]] of Object.entries(folders)) {
  glyphs[category] = {};
  for (const file of (await readdir(`apps/web/public/number_plate/${folder}`)).sort()) {
    const character = file.normalize('NFC').match(pattern)?.[1]; if (!character) throw new Error(`字の名前が読めない: ${file}`);
    const trimmed = await sharp(await readFile(`apps/web/public/number_plate/${folder}/${file}`)).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer({ resolveWithObject: true });
    const scale = px(size) / 100, width = Math.max(1, Math.round(trimmed.info.width * scale)), height = Math.max(1, Math.round(trimmed.info.height * scale * (character === '-' ? layout.bottom.hyphenScaleY : 1)));
    chunks.push(await sharp(trimmed.data).resize({ width, height, fit: 'fill' }).ensureAlpha().extractChannel('alpha').raw().toBuffer());
    glyphs[category][character] = { width, height, offset }; offset += width * height;
  }
}
const source = 'apps/web/src/server/vehicles/plateModel.ts';
await writeFile(path.join(assets, 'plate-glyphs.json'), JSON.stringify({ source, sourceSha256: createHash('sha256').update(await readFile(source)).digest('hex'), glyphs, zlib: deflateSync(Buffer.concat(chunks), { level: 9 }).toString('base64') }) + '\n');

// Webの描画との照合
await build({ entryPoints: [source], bundle: true, platform: 'node', format: 'cjs', packages: 'external', outfile: path.join(cache, 'render.cjs'), alias: { '@': path.join(root, 'apps/web/src') } });
await build({ entryPoints: ['apps/mobile/ui-preview/scene/vehicle-plate.ts'], bundle: true, platform: 'node', format: 'cjs', packages: 'external', outfile: path.join(cache, 'compose.cjs') });
const require = createRequire(import.meta.url), { renderPlateTexture } = require(path.join(cache, 'render.cjs')), { composePlate } = require(path.join(cache, 'compose.cjs'));
process.chdir('apps/web');
for (const [region, classification, hiragana, serial] of [['京都', '480', 'れ', '12-34'], ['京都', '480', 'れ', '56-78'], ['大阪', '483', 'り', '90'], ['練馬', '581', 'れ', '7'], ['神戸', '480', 'り', '1138'], ['なにわ', '480', 'れ', '81-03'], ['和泉', '481', 'り', '55-50'], ['堺', '482', 'り', '1015'], ['姫路', '487', 'れ', '72-64'], ['和歌山', '427', 'り', '33-14'], ['飛鳥', '480', 'り', '7'], ...['三重', '四日市', '鈴鹿', '伊勢志摩', '福井', '徳島', '鳥取'].map((region, i) => [region, '480', 'り', `30-${10 + i}`]), ...[...'あいうえかきくけこわを'].map((kana, i) => ['京都', '480', kana, `20-${10 + i}`])]) {
  const web = await sharp(await renderPlateTexture({ region, classification, hiragana, serial })).ensureAlpha().raw().toBuffer(), app = composePlate({ number_prefix: region, number_class: classification, number_hiragana: hiragana, number_numeric: serial });
  let sum = 0, far = 0; for (let i = 0; i < web.length; i += 4) { if (web[i + 3] < 250) continue; const d = Math.max(...[0, 1, 2].map(c => Math.abs(web[i + c] - app[i + c]))); sum += d; if (d > 60) far++; }
  const mean = sum / (web.length / 4), share = far / (web.length / 4); console.log(region, classification, hiragana, serial, `平均差${mean.toFixed(2)} 大差${(share * 100).toFixed(2)}%`);
  await sharp(Buffer.from(app), { raw: { width: 512, height: 256, channels: 4 } }).png().toFile(path.join(cache, `app-${serial}.png`));
  if (mean > 1.5 || share > .005) throw new Error('Webのナンバーと一致しない');
}
