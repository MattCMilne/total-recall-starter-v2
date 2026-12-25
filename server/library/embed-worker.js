// Runs the small search model on its own thread, so the app stays quick while it works.
import { parentPort, workerData } from 'node:worker_threads';
import { pipeline, env } from '@huggingface/transformers';
env.allowRemoteModels = Boolean(workerData.allowDownload);
env.localModelPath = workerData.modelDir;
env.cacheDir = workerData.cacheDir;
const extractor = await pipeline('feature-extraction', workerData.model, {
  dtype: 'q8', session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
});
parentPort.postMessage({ ready: true });
parentPort.on('message', async ({ id, texts }) => {
  try {
    const out = await extractor(texts, { pooling: 'cls', normalize: true });
    parentPort.postMessage({ id, vectors: out.tolist() });
  } catch (err) { parentPort.postMessage({ id, error: err.message }); }
});
