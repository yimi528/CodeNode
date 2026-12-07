import formats from '../../config/canvas-media.json';

const mimeTypes: Record<string, string> = formats;

export function canvasMediaKind(path?: unknown) {
  if (typeof path !== 'string') return;
  const extension = /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase();
  const mime = extension && Object.prototype.hasOwnProperty.call(mimeTypes, extension) ? mimeTypes[extension] : '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
}
