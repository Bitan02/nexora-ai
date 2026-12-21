// Speaks lines with the Kokoro model on this computer. Its own process, so its memory is freed and it can be stopped.
// In: JSON on stdin. Out: one file of samples per line in the current folder, and one line on stdout for each.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';

let input = '';
for await (const c of process.stdin) input += c;
const { modelDir, voice, lines } = JSON.parse(input);

env.allowRemoteModels = false; // only the files that npm run video:setup checked
env.localModelPath = `${path.dirname(modelDir).replaceAll('\\', '/')}/`;
const tts = await KokoroTTS.from_pretrained(path.basename(modelDir), { dtype: 'q8', device: 'cpu' });
for (const [i, text] of lines.entries()) {
  const { audio } = await tts.generate(text, { voice });
  await writeFile(`${i}.f32`, Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength));
  process.stdout.write(`${i}\n`);
}
