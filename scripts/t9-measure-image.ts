import sharp from 'sharp';
import crypto from 'node:crypto';
import { prepareAnalysisJpeg, prepareStorageJpeg } from '../lib/server/image-node';
(async () => {
  const log = async (name: string, inp: Buffer) => {
    for (const [fn, f] of [['analysis', prepareAnalysisJpeg], ['storage', prepareStorageJpeg]] as const) {
      const out = await f(inp); const m = await sharp(out).metadata(); const st = await sharp(out).stats();
      console.log(name, fn, `fmt=${m.format} ${m.width}x${m.height} space=${m.space} ch=${m.channels} orient=${m.orientation} KB=${(out.length/1024).toFixed(0)} mean=${st.channels.map(c=>c.mean.toFixed(0))}`);
    }
  };
  // EXIF orientation 6: raw 400x200 red-left pixels -> after rotate expect 200x400
  const base = await sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 255, g: 0, b: 0 } } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  console.log('input orientation', (await sharp(base).metadata()).orientation);
  await log('exif6', base);
  // transparent PNG
  const png = await sharp({ create: { width: 300, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  for (const f of [prepareAnalysisJpeg, prepareStorageJpeg]) {
    const o = await f(png); const { data, info } = await sharp(o).raw().toBuffer({ resolveWithObject: true });
    console.log('png-alpha corner px', [...data.subarray(0, info.channels)], 'ch', info.channels);
  }
  // CMYK
  const cmyk = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 200, g: 50, b: 50 } } }).toColourspace('cmyk').jpeg().toBuffer();
  console.log('cmyk input space', (await sharp(cmyk).metadata()).space);
  await log('cmyk', cmyk);
  // small
  const small = await sharp({ create: { width: 50, height: 50, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  await log('50x50', small);
  // noisy 4000x6000
  const raw = crypto.randomBytes(4000 * 6000 * 3);
  const noisy = await sharp(raw, { raw: { width: 4000, height: 6000, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  console.log('noisy input MB', (noisy.length/1048576).toFixed(1));
  await log('noisy4000x6000', noisy);
})();
