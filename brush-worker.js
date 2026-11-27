// Same job as pipeline.js, but running off the page's main thread.
import { runTraining } from './pipeline.js?v=6';
self.onmessage = async (ev) => {
  const { zipBytes, steps, splats, res, highPerf } = ev.data;
  try {
    const out = await runTraining({
      zipBytes: new Uint8Array(zipBytes), steps, splats, res, highPerf,
      onLog: (m) => self.postMessage({ type: 'log', m }),
      onProgress: (p) => self.postMessage({ type: 'progress', ...p }),
    });
    self.postMessage({ type: 'done', ...out, ply: out.ply.buffer }, [out.ply.buffer]);
  } catch (e) {
    self.postMessage({ type: 'error', message: String((e && e.message) || e) });
  }
};
