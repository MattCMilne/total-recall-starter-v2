// Runs the small search model in a process of its own, so the app stays quick while it works and the model can rest and come back.
import { pipeline, env } from '@huggingface/transformers';
const workerData = JSON.parse(process.argv[2]);
process.on('disconnect', () => process.exit(0)); // the app is gone, so nobody needs this one any more
env.allowRemoteModels = Boolean(workerData.allowDownload);
env.localModelPath = workerData.modelDir;
env.cacheDir = workerData.cacheDir;
const extractor = await pipeline('feature-extraction', workerData.model, {
  dtype: 'q8', session_options: { intraOpNumThreads: 1, interOpNumThreads: 1 },
});
process.send({ ready: true });
process.on('message', async ({ id, texts }) => {
  try {
    const out = await extractor(texts, { pooling: 'cls', normalize: true });
    process.send({ id, vectors: out.tolist() });
  } catch (err) { process.send({ id, error: err.message }); }
});
