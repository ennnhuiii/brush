// Runs one training job. No page (DOM) code in here, so it works on the main thread
// and inside a Web Worker.
import init, { BrushApp } from './brush_js.js';
import { unzipSync } from './fflate.mjs';

async function dirFor(root, parts) {
  let d = root;
  for (const p of parts) d = await d.getDirectoryHandle(p, { create: true });
  return d;
}
async function writeFile(root, path, bytes) {
  const parts = path.split('/').filter(Boolean);
  const name = parts.pop();
  const d = await dirFor(root, parts);
  const fh = await d.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(bytes);
  await w.close();
}

const describe = (a) => { const i = a.info || {}; return `${i.vendor || '?'} / ${i.architecture || '?'} / ${i.device || ''} ${i.description || ''}`.trim(); };

export async function runTraining({ zipBytes, steps, splats, res, onLog, onProgress, highPerf, gpu }) {
  let opfs = null, jobName = null;
  try {
    const t0 = performance.now();
    await init();
    const app = new BrushApp();
    if (gpu) {
      app.initExisting(gpu.adapter, gpu.device, gpu.device.queue);
      onLog('Brush is sharing the page\'s own GPU device: ' + describe(gpu.adapter));
    } else if (highPerf) {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) throw new Error('no high-performance GPU adapter available');
      const limits = {}; for (const k in adapter.limits) limits[k] = adapter.limits[k];
      const device = await adapter.requestDevice({ requiredFeatures: [...adapter.features], requiredLimits: limits });
      app.initExisting(adapter, device, device.queue);
      onLog('Brush is using the high-performance adapter: ' + describe(adapter));
    } else {
      await app.init();
      const a = await navigator.gpu.requestAdapter();
      onLog('default adapter (probably what Brush uses): ' + (a ? describe(a) : 'none'));
    }
    onLog(`Brush ready (${((performance.now() - t0) / 1000).toFixed(1)} s)`);

    const files = unzipSync(zipBytes);
    const names = Object.keys(files).filter((n) => !n.endsWith('/'));
    onLog(`zip has ${names.length} files`);

    opfs = await navigator.storage.getDirectory();
    jobName = 'job-' + Date.now();
    const dir = await opfs.getDirectoryHandle(jobName, { create: true });
    for (const n of names) await writeFile(dir, n, files[n]);
    await writeFile(dir, 'args.txt', new TextEncoder().encode(
      `--total-train-iters ${steps} --max-splats ${splats} --max-resolution ${res}`));
    onLog('files copied, starting training');

    const training = app.startTrainingFromDirectory(dir, async (cfg) => cfg);
    const tStart = performance.now();
    let done = 0, splatCount = 0, brushMs = 0;
    const stepTimes = [];
    for (;;) {
      const tCall = performance.now();
      const msgs = await training.trainSteps(1);
      stepTimes.push(performance.now() - tCall);
      if (!msgs.length) break;
      for (const m of msgs) {
        if (m.iter != null) done = Math.max(done, m.iter);
        if (m.numSplats != null) splatCount = m.numSplats;
        if (m.elapsedMs != null) brushMs = m.elapsedMs;
        if (m.text) onLog('warning: ' + m.text);
        if (m.trainViews != null) onLog(`dataset loaded: ${m.trainViews} training photos`);
        m.free();
      }
      const win = stepTimes.slice(-50).sort((a, b) => a - b);
      onProgress({ done, splatCount, brushMs, wallMs: performance.now() - tStart,
                   medMs: win[Math.floor(win.length / 2)] || 0, maxMs: win[win.length - 1] || 0 });
      // Do not wait for the stream to close: the splats after the last step are the final model.
      if (done >= steps) break;
    }
    const wallMs = performance.now() - tStart;
    const snap = training.currentSplats();
    if (!snap) throw new Error('no splats were produced');
    const ply = await snap.toPly();
    const numSplats = snap.numSplats;
    snap.free(); training.free();
    return { ply, numSplats, brushMs, wallMs, done };
  } finally {
    try { if (opfs && jobName) await opfs.removeEntry(jobName, { recursive: true }); } catch (_) {}
  }
}
