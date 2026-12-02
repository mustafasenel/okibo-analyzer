import sharp from 'sharp';
import crypto from 'node:crypto';
import { prepareAnalysisJpeg } from '../lib/server/image-node';
(async () => {
  for (const [w,h] of [[6000,6000],[2000,2000]]) {
    const noisy = await sharp(crypto.randomBytes(w*h*3), { raw: { width: w, height: h, channels: 3 } }).png({compressionLevel:0}).toBuffer();
    const o = await prepareAnalysisJpeg(noisy);
    const m = await sharp(o).metadata();
    console.log(`noise ${w}x${h} -> ${m.width}x${m.height} bytes=${o.length} limit=1048576 over=${o.length>1048576}`);
  }
  // transparent white-rgb alpha=0 and opaque-ish logo
  for (const bg of [{r:255,g:255,b:255,alpha:0},{r:0,g:0,b:0,alpha:0},{r:255,g:0,b:0,alpha:0.5}]) {
    const png = await sharp({create:{width:20,height:20,channels:4,background:bg}}).png().toBuffer();
    const { data } = await sharp(await prepareAnalysisJpeg(png)).raw().toBuffer({resolveWithObject:true});
    console.log('bg',JSON.stringify(bg),'-> corner',[...data.subarray(0,3)]);
  }
})();
