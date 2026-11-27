// Same job as pipeline.js, but running off the page's main thread.
import { runTraining } from './pipeline.js?v=5';
self.onmessage = async (ev) => {
  const { zipBytes, steps, splats, res } = ev.data;
  try {
    const out = await runTraining({
      zipBytes: new Uint8Array(zipBytes), steps, splats, res,
      onLog: (m) => self.postMessage({ type: 'log', m }),
      onProgress: (p) => self.postMessage({ type: 'progress', ...p }),
    });
    self.postMessage({ type: 'done', ...out, ply: out.ply.buffer }, [out.ply.buffer]);
  } catch (e) {
    self.postMessage({ type: 'error', message: String((e && e.message) || e) });
  }
};
