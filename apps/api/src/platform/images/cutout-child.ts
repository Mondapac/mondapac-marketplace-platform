/**
 * The child process of the `local-cpu` cutout engine (photo studio phase 2b). It reads one request
 * from stdin (12-byte header `CUT1`, width, height, then 8-bit RGB), runs the ONNX model on the
 * CPU and writes one answer to stdout (8-byte header width, height, then one mask byte per pixel).
 * It has no secrets, never touches the network or the database, and exits when done. A failure is
 * one line `code:<known code>` on stderr and a non-zero exit.
 *
 * The model contract (BiRefNet `birefnet-general`, 1024 x 1024 input normalised with the ImageNet
 * mean and deviation, one sigmoid-logit channel out) is checked by the recorded eval of phase 2e;
 * until then this child is for staging tests only.
 */
import sharp from 'sharp';

/** The part of the ONNX runtime this child uses. */
interface OrtSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { readonly data: Float32Array }>>;
}
interface Ort {
  readonly InferenceSession: {
    create(path: string, options?: unknown): Promise<OrtSession>;
  };
  readonly Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
}

const SIDE = 1024;
const MEAN = [0.485, 0.456, 0.406] as const;
const STD = [0.229, 0.224, 0.225] as const;

async function readAll(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function fail(code: 'cutout.unavailable' | 'cutout.out-of-memory' | 'cutout.failed'): never {
  process.stderr.write(`code:${code}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const input = await readAll();
  if (input.length < 12 || input.readUInt32LE(0) !== 0x43555431) fail('cutout.failed');
  const width = input.readUInt32LE(4);
  const height = input.readUInt32LE(8);
  if (input.length !== 12 + width * height * 3) fail('cutout.failed');
  const modelPath = process.env['CUTOUT_MODEL_PATH'];
  if (modelPath === undefined || modelPath === '') fail('cutout.unavailable');

  // The runtime is an optional install of the staging image (see docs); missing = unavailable.
  const ort = await import('onnxruntime-node')
    .then((loaded) => loaded as unknown as Ort)
    .catch(() => null);
  if (ort === null) fail('cutout.unavailable');

  const resized = await sharp(input.subarray(12), { raw: { width, height, channels: 3 } })
    .resize(SIDE, SIDE, { fit: 'fill' })
    .raw()
    .toBuffer();
  const plane = SIDE * SIDE;
  const tensorData = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      tensorData[c * plane + i] = (resized[i * 3 + c]! / 255 - MEAN[c]!) / STD[c]!;
    }
  }
  const session = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
  });
  const feeds = {
    [session.inputNames[0] as string]: new ort.Tensor('float32', tensorData, [1, 3, SIDE, SIDE]),
  };
  const results = await session.run(feeds);
  const raw = results[session.outputNames[0] as string]!.data;
  const mask8 = Buffer.alloc(plane);
  for (let i = 0; i < plane; i += 1) {
    const probability = 1 / (1 + Math.exp(-raw[i]!));
    mask8[i] = Math.round(Math.min(1, Math.max(0, probability)) * 255);
  }
  const back = await sharp(mask8, { raw: { width: SIDE, height: SIDE, channels: 1 } })
    .resize(width, height, { fit: 'fill' })
    // A one-channel raw input comes back as three equal channels unless one is picked (found by
    // the phase 2e eval: the engine rejected every answer as the wrong size).
    .extractChannel(0)
    .raw()
    .toBuffer();
  const header = Buffer.alloc(8);
  header.writeUInt32LE(width, 0);
  header.writeUInt32LE(height, 4);
  process.stdout.write(Buffer.concat([header, back]));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  fail(/memory|alloc/i.test(message) ? 'cutout.out-of-memory' : 'cutout.failed');
});
