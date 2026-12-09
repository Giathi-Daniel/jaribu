/**
 * Prepares a photo on the phone before upload:
 *  - shrinks it to at most 1280 px, so it uploads quickly on mobile data
 *  - re-encodes it as JPEG, which drops EXIF metadata such as GPS location
 *  - turns iPhone HEIC photos into JPEG (Safari can decode HEIC into a canvas)
 */
const MAX_EDGE = 1280;
const QUALITY = 0.86;

async function decode(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* fall through to <img> decoding (older Safari, HEIC) */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function preparePhoto(file) {
  if (!file?.type?.startsWith('image/') && !/\.(heic|heif)$/i.test(file?.name ?? '')) {
    throw new Error('Please choose a photo.');
  }
  let source;
  try {
    source = await decode(file);
  } catch {
    throw new Error('This photo format is not supported. Please choose a JPEG or PNG.');
  }
  const width = source.width;
  const height = source.height;
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close?.();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  if (!blob) throw new Error('Could not process this photo. Please try another.');
  return { blob, previewUrl: URL.createObjectURL(blob), width: canvas.width, height: canvas.height };
}
