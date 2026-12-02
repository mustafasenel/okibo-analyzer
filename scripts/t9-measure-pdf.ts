import fs from 'node:fs';
import { renderPdf } from '../lib/server/pdf-node';
(async () => {
  const [f, max] = process.argv.slice(2);
  const buf = fs.readFileSync(f);
  const t0 = Date.now(); let peakRss = 0, peakHeap = 0;
  const iv = setInterval(() => { const m = process.memoryUsage(); peakRss = Math.max(peakRss, m.rss); peakHeap = Math.max(peakHeap, m.heapUsed); }, 100);
  try {
    const { pages } = await renderPdf(buf, f, max ? Number(max) : undefined);
    const jb = pages.reduce((a, p) => a + p.jpeg.length, 0);
    console.log(JSON.stringify({ f, pages: pages.length, ms: Date.now() - t0, peakRssMB: +(peakRss/1048576).toFixed(0), peakHeapMB: +(peakHeap/1048576).toFixed(0), jpegMB: +(jb/1048576).toFixed(1), textPages: pages.filter(p => p.text !== undefined).length }));
  } catch (e: any) { console.log(JSON.stringify({ f, err: e.code ?? e.name, msg: e.message, ms: Date.now() - t0 })); }
  clearInterval(iv);
})();
