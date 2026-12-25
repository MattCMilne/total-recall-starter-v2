// Fetches the small search model once, while the app is being built, and checks its fingerprint.
// 34 MB, free, Apache 2.0, from Snowflake. After this the app never needs the internet to search.
import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const REPO = 'Snowflake/snowflake-arctic-embed-s';
const REVISION = 'e596f507467533e48a2e17c007f0e1dacc837b33';
const FILES = {
  'config.json': '4e519aa92ec40943356032afe458c8829d70c5766b109e4a57490b82f72dcfb7',
  'onnx/model_quantized.onnx': 'f93ff225320628d2e88baf2a395cae791b0e3b27edf5c70bf7b312a4d3260c14',
  'special_tokens_map.json': '5d5b662e421ea9fac075174bb0688ee0d9431699900b90662acd44b2a350503a',
  'tokenizer.json': '91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854',
  'tokenizer_config.json': '9ca59277519f6e3692c8685e26b94d4afca2d5438deff66483db495e48735810',
};
const dir = fileURLToPath(new URL('../models/arctic-embed-s/', import.meta.url));
const print = (b) => createHash('sha256').update(b).digest('hex');

for (const [name, want] of Object.entries(FILES)) {
  const to = dir + name;
  const have = await readFile(to).catch(() => null);
  if (have && print(have) === want) { console.log('already here:', name); continue; }
  let data = null;
  for (let i = 0; i < 4 && !data; i++) {
    const res = await fetch(`https://huggingface.co/${REPO}/resolve/${REVISION}/${name}`).catch(() => null);
    if (res?.ok) data = Buffer.from(await res.arrayBuffer());
    else await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
  }
  if (!data) throw new Error(`Could not download ${name}`);
  if (print(data) !== want) throw new Error(`${name} is not the file it should be. Stopping.`);
  await mkdir(to.slice(0, to.lastIndexOf('/')), { recursive: true });
  await writeFile(to, data);
  console.log('downloaded:', name);
}
