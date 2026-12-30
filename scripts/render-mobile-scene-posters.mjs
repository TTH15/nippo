// 起動中の隔離プレビューから、同じ3Dモデル/カメラの静止フォールバックを生成。
// PLAYWRIGHT_MODULEで既存のPlaywrightインストールを指定できる。外部サイトは開かない。
import { createRequire } from 'node:module';
import { writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = `http://127.0.0.1:${process.env.PREVIEW_PORT || 3202}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 1050 }, reducedMotion: 'reduce' });
  await page.goto(`${origin}/preview/admin/mobile?screen=home-design&board=scene`);
  const out = 'apps/mobile/ui-preview/scene/assets'; const files = [];
  for (const dark of [false, true]) {
    if (dark) await page.getByRole('button', { name: '夜にする', exact: true }).click();
    for (const [label, base] of [['稼働前', 'van'], ['休み', 'off']]) {
      await page.getByRole('button', { name: label, exact: true }).click();
      await page.waitForFunction(() => Number(document.querySelector('canvas')?.dataset.frames) > 0);
      const data = await page.locator('canvas').evaluate(canvas => ({ data: canvas.toDataURL('image/png').split(',')[1], width: canvas.width, height: canvas.height }));
      const filename = `${base}${dark ? '-dark' : ''}-poster.png`, bytes = Buffer.from(data.data, 'base64');
      await writeFile(`${out}/${filename}`, bytes); files.push({ filename, width: data.width, height: data.height, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
  // 縦長シートも同じ共通シーンから出力。操作UI/グラデーションは画像へ焼き込まない。
  for (const [filename, condition] of [['session-poster.png', ''], ['session-dark-poster.png', '&night=1'], ['session-rain-poster.png', '&weather=rain']]) {
  await page.goto(`${origin}/preview/admin/mobile?screen=home-design&board=ribbon&state=working${condition}`);
  const sheet = page.getByRole('dialog', { name: '稼働中モーダル', exact: true });
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="稼働中モーダル"] canvas')?.dataset.frames) > 0);
  const data = await sheet.locator('canvas').evaluate(canvas => ({ data: canvas.toDataURL('image/png').split(',')[1], width: canvas.width, height: canvas.height }));
  const bytes = Buffer.from(data.data, 'base64');
  await writeFile(`${out}/${filename}`, bytes); files.push({ filename, width: data.width, height: data.height, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  await writeFile(`${out}/poster-manifest.json`, JSON.stringify({ source: 'create-scene.ts', townSha256: createHash('sha256').update(await readFile('apps/mobile/ui-preview/scene/town.ts')).digest('hex'), sourceSha256: createHash('sha256').update(await readFile('apps/mobile/ui-preview/scene/create-scene.ts')).digest('hex'), plateInputs: Object.fromEntries(await Promise.all(['apps/mobile/ui-preview/vehicle.ts', 'apps/mobile/ui-preview/scene/vehicle-plate.ts', 'apps/mobile/ui-preview/scene/assets/plate-glyphs.json'].map(async path => [path, createHash('sha256').update(await readFile(path)).digest('hex')]))), vehicleSha256: JSON.parse(await readFile(`${out}/manifest.json`, 'utf8')).models['every-da17v'].glbSha256, renderer: 'Three 0.180.0 / Chrome SwiftShader / ACES exposure 1.05', generatedImages: false, files }, null, 2) + '\n');
  console.log(files);
} finally { await browser.close(); }
