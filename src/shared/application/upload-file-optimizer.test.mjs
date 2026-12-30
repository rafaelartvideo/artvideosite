import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { prepareImageForUpload, prepareFileForUpload, jpegExifOrientation, rotatePhotoFile } from './upload-file-optimizer.ts';

// Canvas is a browser API. The adapter models its observable encoding contract,
// including browsers returning PNG when the requested encoder is unavailable.
const originals = { bitmap: globalThis.createImageBitmap, document: globalThis.document, Image: globalThis.Image };
afterEach(() => {
  globalThis.createImageBitmap = originals.bitmap;
  globalThis.document = originals.document;
  globalThis.Image = originals.Image;
});
function browser({ actualType = 'image/webp', bytes = 1000, failDraw = false, transparent = false } = {}) {
  const state = { closed: 0, decoded: 0, canvas: null, drawnSize: null, transforms: [], encodedSize: null };
  globalThis.createImageBitmap = async () => { state.decoded++; return { width: 4000, height: 3000, close() { state.closed++; } }; };
  globalThis.document = { createElement() {
    state.canvas = { width: 0, height: 0, getContext() { return {
      save() {}, restore() {}, translate() {}, transform(...matrix) { state.transforms.push(matrix); },
      drawImage(_image, _x, _y, width, height) { if (failDraw) throw Error('draw failed'); state.drawnSize = [width, height]; },
      getImageData() { return { data: new Uint8ClampedArray([0, 0, 0, transparent ? 100 : 255]) }; },
    }; }, toBlob(callback, type) { state.encodedSize = [state.canvas.width, state.canvas.height]; callback(new Blob([new Uint8Array(bytes)], { type: actualType === 'requested' ? type : actualType })); } };
    return state.canvas;
  } };
  return state;
}
const photo = () => new File([new Uint8Array(500_000)], 'camera.jpg', { type: 'image/jpeg' });

test('unsupported WebP encoder keeps actual PNG MIME and extension', async () => {
  browser({ actualType: 'image/png' });
  const result = await prepareImageForUpload(photo());
  assert.equal(result.type, 'image/png');
  assert.equal(result.name, 'camera.png');
});
test('releases decoded image and canvas backing buffer after encoding', async () => {
  const state = browser();
  await prepareImageForUpload(photo());
  assert.equal(state.closed, 1);
  assert.equal(state.canvas.width, 0);
  assert.equal(state.canvas.height, 0);
});
test('same source and prepared result are not recompressed for the same preset', async () => {
  const state = browser();
  const source = photo();
  const [first, second] = await Promise.all([prepareImageForUpload(source), prepareImageForUpload(source)]);
  assert.equal(first, second);
  assert.equal(await prepareImageForUpload(first), first);
  assert.equal(state.decoded, 1);
});
test('falls back to HTML image decoder and revokes its temporary URL', async () => {
  const state = browser();
  globalThis.createImageBitmap = undefined;
  globalThis.Image = class {
    width = 4000; height = 3000; naturalWidth = 4000; naturalHeight = 3000;
    set src(value) { this.url = value; if (value) queueMicrotask(() => this.onload()); }
  };
  const originalRevoke = URL.revokeObjectURL;
  const revoked = [];
  URL.revokeObjectURL = url => { revoked.push(url); originalRevoke(url); };
  try {
    const source = photo();
    const result = await prepareImageForUpload(source);
    assert.notEqual(result, source);
    assert.equal(revoked.length, 1);
    assert.match(revoked[0], /^blob:/);
    assert.equal(state.canvas.width, 0);
  } finally { URL.revokeObjectURL = originalRevoke; }
});
test('upload caps validate final encoded bytes and decoder fallback bytes', async () => {
  browser({ bytes: 600_000 });
  await assert.rejects(prepareImageForUpload(photo(), 'service-photo', 200_000), /limite/i);
  globalThis.createImageBitmap = async () => { throw Error('unreadable'); };
  globalThis.Image = undefined;
  const originalWarn = console.warn;
  console.warn = () => {};
  try { await assert.rejects(prepareImageForUpload(photo(), 'service-photo', 200_000), /limite/i); }
  finally { console.warn = originalWarn; }
});
test('generic documents including scanned PNG are preserved byte for byte', async () => {
  browser();
  for (const type of ['image/png', 'application/pdf', 'image/svg+xml', 'image/gif']) {
    const source = new File([new Uint8Array(500_000)], 'document', { type });
    assert.equal(await prepareFileForUpload(source, 'document-image'), source);
  }
});
test('animated PNG and WebP skip canvas to preserve all frames', async () => {
  const state = browser();
  const png = new Uint8Array(500_000);
  png.set([137,80,78,71,13,10,26,10]);
  new DataView(png.buffer).setUint32(8, 8);
  png.set(new TextEncoder().encode('acTL'), 12);
  const webp = new Uint8Array(500_000);
  webp.set(new TextEncoder().encode('RIFF'), 0);
  webp.set(new TextEncoder().encode('WEBPANIM'), 8);
  for (const [bytes, type] of [[png, 'image/png'], [webp, 'image/webp']]) {
    const source = new File([bytes], 'animated', { type });
    assert.equal(await prepareImageForUpload(source), source);
  }
  assert.equal(state.decoded, 0);
});
test('decode failure preserves original and oversized source is rejected', async () => {
  globalThis.createImageBitmap = async () => { throw Error('unreadable'); };
  globalThis.Image = undefined;
  const source = photo();
  assert.equal(await prepareImageForUpload(source), source);
  await assert.rejects(prepareImageForUpload(new File([new Uint8Array(26 * 1024 * 1024)], 'big.jpg', { type: 'image/jpeg' })), /25 MB/);
});

test('labels retain more readable pixels than normal service photos', async () => {
  const state = browser();
  await prepareImageForUpload(photo(), 'service-photo');
  assert.deepEqual(state.drawnSize, [1600, 1200]);
  await prepareImageForUpload(photo(), 'service-label');
  assert.deepEqual(state.drawnSize, [2200, 1650]);
});
test('SAC transparent image remains PNG with its alpha channel', async () => {
  browser({ actualType: 'requested', transparent: true });
  const source = new File([new Uint8Array(500_000)], 'logo.png', { type: 'image/png' });
  const result = await prepareImageForUpload(source, 'sac-image');
  assert.equal(result.type, 'image/png');
  assert.equal(result.name, 'logo.png');
});
test('encoding failure releases image resources and preserves original bytes', async () => {
  const state = browser({ failDraw: true });
  const source = photo();
  const originalWarn = console.warn;
  console.warn = () => {};
  try { assert.equal(await prepareImageForUpload(source), source); }
  finally { console.warn = originalWarn; }
  assert.equal(state.closed, 1);
  assert.equal(state.canvas.width, 0);
  assert.equal(state.canvas.height, 0);
});
test('encoder can reach the allowed minimum quality when needed to meet upload target', async () => {
  browser();
  const createCanvas = globalThis.document.createElement;
  globalThis.document.createElement = () => {
    const canvas = createCanvas();
    canvas.toBlob = (callback, type, quality) => callback(new Blob([new Uint8Array(quality <= 0.68 ? 800_000 : Math.round(1_000_000 + quality * 100_000))], { type }));
    return canvas;
  };
  for (const preset of ['service-photo', 'sac-image']) {
    const result = await prepareImageForUpload(photo(), preset);
    assert.equal(result.size, 800_000);
  }
});

test('evidence images retain readable resolution and are compressed before upload', async () => {
  const state = browser({ bytes: 280_000 });
  const source = new File([new Uint8Array(3_500_000)], 'comprovante.jpg', { type: 'image/jpeg' });
  const result = await prepareImageForUpload(source, 'evidence-photo', 10 * 1024 * 1024);
  assert.equal(result.type, 'image/webp');
  assert.equal(result.name, 'comprovante.webp');
  assert.equal(result.size, 280_000);
  assert.deepEqual(state.drawnSize, [2560, 1920]);
});
test('evidence image encoder failure does not silently upload a large original', async () => {
  browser({ failDraw: true });
  const source = new File([new Uint8Array(3_500_000)], 'comprovante.jpg', { type: 'image/jpeg' });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    await assert.rejects(prepareImageForUpload(source, 'evidence-photo'), /Não foi possível otimizar/);
  } finally {
    console.warn = originalWarn;
  }
});

test('EXIF orientation is normalized for small CRM photos but not WhatsApp or generic documents', async () => {
  const bytes = Uint8Array.from([255,216,255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0,255,217]);
  const source = new File([bytes], 'portrait.jpg', { type: 'image/jpeg' });
  assert.equal(await jpegExifOrientation(source), 6);
  browser({ actualType: 'requested', bytes: 1000 });
  globalThis.createImageBitmap = async (input) => {
    assert.equal(await jpegExifOrientation(input), 1);
    return { width: 40, height: 20, close() {} };
  };
  assert.notEqual(await prepareImageForUpload(source, 'service-photo'), source);
  assert.equal(await prepareImageForUpload(source, 'whatsapp-image'), source);
  assert.equal(await prepareFileForUpload(source, 'document-image'), source);
});
test('manual rotation swaps axes and preserves original file', async () => {
  const state = browser({ actualType: 'requested' });
  const create = globalThis.document.createElement;
  const transforms = [];
  globalThis.document.createElement = () => {
    const canvas = create();
    const getContext = canvas.getContext;
    canvas.getContext = () => ({ ...getContext(), translate(x,y) { transforms.push([x,y]); }, rotate(value) { transforms.push(value); } });
    return canvas;
  };
  const source = photo();
  const result = await rotatePhotoFile(source, 90);
  assert.notEqual(result, source);
  assert.equal(result.type, source.type);
  assert.deepEqual(transforms, [[1500,2000], Math.PI/2]);
  assert.deepEqual(state.drawnSize, [4000,3000]);
  assert.equal(state.closed, 1);
  assert.equal(await rotatePhotoFile(source, 360), source);
});

test('a failed preparation is retried with the same file instead of staying cached', async () => {
  const source = photo();
  browser({ failDraw: true });
  await assert.rejects(prepareImageForUpload(source, 'evidence-photo'), /otimizar a imagem/);
  browser({ actualType: 'requested' });
  const prepared = await prepareImageForUpload(source, 'evidence-photo');
  assert.equal(prepared.type, 'image/webp');
});

test('generic upload routes videos through shared preparation, normalizes missing MIME and rejects oversize', async () => {
  const source = new File([new Uint8Array(1000)], 'camera.MOV');
  const result = await prepareFileForUpload(source);
  assert.equal(result.type, 'video/quicktime');
  assert.equal(result.size, source.size);
  assert.equal(await prepareFileForUpload(source), result);
  assert.equal(await prepareFileForUpload(result), result);
  await assert.rejects(prepareFileForUpload(new File([new Uint8Array(51 * 1024 * 1024)], 'big.mp4', {type:'video/mp4'})), /50 MB/);
});

test('video encoding maintains audio, duration, dimensions and only replaces smaller results', async () => {
  const { equivalentVideo, smallerVideoFile, videoEncodeArgs } = await import('./video-encoding.ts');
  const input = new File([new Uint8Array(4_000)], 'camera.mov', { type: 'video/quicktime', lastModified: 123 });
  assert.equal(smallerVideoFile(input, new Uint8Array(5000)), input);
  assert.equal(smallerVideoFile(input, new Uint8Array(0)), input);
  const compressed = smallerVideoFile(input, new Uint8Array(800));
  assert.equal(compressed.name, 'camera.mp4');
  assert.equal(compressed.type, 'video/mp4');
  assert.equal(compressed.lastModified, 123);
  const source = {format:{duration:'30'},streams:[{codec_type:'video'},{codec_type:'audio'}]};
  assert.equal(equivalentVideo(source, source), true);
  assert.equal(equivalentVideo(source, {...source,format:{duration:'28'}}), false);
  assert.equal(equivalentVideo(source, {...source,streams:[{codec_type:'video'}]}), false);
  const args = videoEncodeArgs('source','out');
  assert.ok(args.includes('0:a?'));
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('aac'));
  assert.ok(!args.includes('-t'));
  assert.ok(args.some(arg=>arg.includes('force_original_aspect_ratio=decrease')));
});

test('JPEG EXIF transforms all orientations exactly once before WebP encoding', async () => {
  const matrices = {
    2: [-1, 0, 0, 1, 40, 0], 3: [-1, 0, 0, -1, 40, 20],
    4: [1, 0, 0, -1, 0, 20], 5: [0, 1, 1, 0, 0, 0],
    6: [0, 1, -1, 0, 20, 0], 7: [0, -1, -1, 0, 20, 40],
    8: [0, -1, 1, 0, 0, 40],
  };
  for (const orientation of [2,3,4,5,6,7,8]) {
    const bytes = Uint8Array.from([255,216,255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,orientation,0,0,0,0,0,0,0,255,217]);
    const source = new File([bytes], 'camera.jpg', { type: 'image/jpeg' });
    const state = browser({ bytes: 1000 });
    globalThis.createImageBitmap = async input => {
      assert.equal(await jpegExifOrientation(input), 1, 'decoder receives neutral metadata');
      assert.equal(input.size, source.size);
      return { width: 40, height: 20, close() {} };
    };
    const result = await prepareImageForUpload(source, 'service-label');
    assert.equal(result.type, 'image/webp');
    assert.deepEqual(state.encodedSize, orientation >= 5 ? [20,40] : [40,20]);
    assert.deepEqual(state.transforms, [matrices[orientation]]);
    assert.equal(await jpegExifOrientation(source), orientation, 'original remains unchanged');
  }
});
