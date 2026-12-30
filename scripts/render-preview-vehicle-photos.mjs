// 撮影プレビューでカメラ映像の代わりに使う軽バンの写真を、街の3Dシーンから書き出す。
// 使い方: PLAYWRIGHT_MODULE=<path> node scripts/render-preview-vehicle-photos.mjs
import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { outputFiles } = await require('esbuild').build({
  stdin: { contents: `
    import * as T from 'three';
    import { createDrivingScene } from './apps/mobile/ui-preview/scene/create-scene';
    // 車は +Z を向く。右側面は -X 側。
    const shots = { front: [0, 1.25, 7.2, 900, 1400, 40], rear: [0, 1.25, -7.2, 900, 1400, 40], left: [6, 1.15, 0, 1600, 900, 32], right: [-6.2, 1.15, 0, 1600, 900, 32] };
    const world = createDrivingScene('working', { vehicleId: 'every-da17v' });
    const x = world.scene.getObjectByName('vehicle-shadow').position.x;
    const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    globalThis.photos = Object.fromEntries(Object.entries(shots).map(([name, [dx, y, z, w, h, fov]]) => {
      renderer.setSize(w, h);
      const camera = new T.PerspectiveCamera(fov, w / h, .1, 140);
      camera.position.set(x + dx, y, z); camera.lookAt(x, name === 'front' || name === 'rear' ? .95 : .9, 0);
      renderer.render(world.scene, camera);
      return [name, renderer.domElement.toDataURL('image/jpeg', .82)];
    }));
  `, resolveDir: process.cwd() }, bundle: true, write: false, format: 'iife', platform: 'browser', loader: { '.png': 'dataurl', '.jpg': 'dataurl' },
});
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', e => { throw e; });
  await page.setContent('<!doctype html><html></html>');
  await page.addScriptTag({ content: outputFiles[0].text });
  for (const [name, data] of Object.entries(await page.evaluate(() => globalThis.photos))) {
    const bytes = Buffer.from(data.split(',')[1], 'base64');
    await writeFile(`scripts/preview-photos/${name}.jpg`, bytes); console.log(name, bytes.length);
  }
} finally { await browser.close(); }
