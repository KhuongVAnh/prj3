/**
 * Nén ảnh trước khi đưa lên bảng trắng.
 * File gốc tối đa 8 MB. Bản lưu là data URL PNG/JPEG/WEBP, gửi một lần khi tạo.
 */

import i18n from '../i18n';

export const MAX_IMAGE_DATA_URL_LENGTH = 240_000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(i18n.t('whiteboard.imageReadFailed')));
    };
    image.src = url;
  });
}

function sampleHasAlpha(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 32) {
    if (data[i] < 250) return true;
  }
  return false;
}

function fitBox(pixelWidth: number, pixelHeight: number): { width: number; height: number } {
  const aspect = pixelWidth / Math.max(1, pixelHeight);
  let width = 0.3;
  let height = (width * 1920) / aspect / 1080;
  if (height > 0.7) {
    height = 0.7;
    width = (height * 1080 * aspect) / 1920;
  }
  return {
    width: Math.round(width * 10000) / 10000,
    height: Math.round(height * 10000) / 10000
  };
}

export async function prepareWhiteboardImage(
  file: File
): Promise<{ imageData: string; width: number; height: number }> {
  const extensionOk = /\.(png|jpe?g|webp)$/i.test(file.name);
  const mimeOk =
    file.type === '' || file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp';
  if (!extensionOk || !mimeOk) {
    throw new Error(i18n.t('whiteboard.imageType'));
  }
  if (file.size <= 0) throw new Error(i18n.t('whiteboard.imageEmpty'));
  if (file.size > MAX_FILE_BYTES) throw new Error(i18n.t('whiteboard.imageTooLarge'));

  const source = await loadImage(file);
  if (source.width < 1 || source.height < 1) throw new Error(i18n.t('whiteboard.imageSizeUnknown'));

  let maxEdge = 960;
  let quality = 0.72;
  let dataUrl = '';
  let outW = 1;
  let outH = 1;

  for (let attempt = 0; attempt < 6 && !dataUrl; attempt += 1) {
    const scale = Math.min(1, maxEdge / Math.max(source.width, source.height));
    outW = Math.max(1, Math.round(source.width * scale));
    outH = Math.max(1, Math.round(source.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(i18n.t('whiteboard.imageProcessFailed'));
    ctx.drawImage(source, 0, 0, outW, outH);

    const opaque = file.type === 'image/jpeg' || !sampleHasAlpha(ctx, outW, outH);
    if (opaque) {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    } else {
      const webp = canvas.toDataURL('image/webp', quality);
      dataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
    }

    if (
      dataUrl.length > MAX_IMAGE_DATA_URL_LENGTH ||
      !/^data:image\/(png|jpeg|webp);base64,/i.test(dataUrl)
    ) {
      dataUrl = '';
      quality = Math.max(0.42, quality - 0.1);
      maxEdge = Math.round(maxEdge * 0.72);
    }
  }

  if (!dataUrl) {
    throw new Error(i18n.t('whiteboard.imageStillTooLarge'));
  }

  return { imageData: dataUrl, ...fitBox(outW, outH) };
}
