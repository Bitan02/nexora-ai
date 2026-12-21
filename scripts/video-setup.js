// Downloads the voice for videos once (about 92 MB) and checks that the files are exactly the expected ones.
//   npm run video:setup
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const FROM = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231'; // Apache 2.0
const FILES = {
  'config.json': 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
  'tokenizer.json': '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
  'tokenizer_config.json': 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
  'onnx/model_quantized.onnx': 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
};
const dir = path.resolve(import.meta.dirname, '../storage/models/kokoro');
const sha = (b) => createHash('sha256').update(b).digest('hex');
await mkdir(path.join(dir, 'onnx'), { recursive: true });
for (const [name, expected] of Object.entries(FILES)) {
  const file = path.join(dir, name);
  if (await readFile(file).then((b) => sha(b) === expected, () => false)) { console.log(`ok          ${name}`); continue; }
  const res = await fetch(`${FROM}/${name}`);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (sha(bytes) !== expected) throw new Error(`${name} is not the expected file and was not saved`);
  await writeFile(`${file}.part`, bytes);
  await rename(`${file}.part`, file);
  console.log(`downloaded  ${name}`);
}
