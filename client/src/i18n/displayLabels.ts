import type { TFunction } from 'i18next';

const SERVER_WHITEBOARD_REASONS: Record<string, string> = {
  'Bảng trắng đang đóng.': 'whiteboard.closed',
  'Bảng trắng chỉ chứa tối đa 12 ảnh.': 'whiteboard.maxImages',
  'Bảng trắng đã hết dung lượng ảnh.': 'whiteboard.imageQuota'
};

export function translateWhiteboardNotice(message: string, t: TFunction): string {
  const key = SERVER_WHITEBOARD_REASONS[message];
  return key ? t(key) : message;
}

export function displayCameraLabel(label: string, t: TFunction): string {
  if (label === 'Shared Screen' || label === 'Màn hình chia sẻ' || label === 'Shared screen') {
    return t('camera.sharedScreen');
  }
  const numbered = label.match(/^Camera (\d+)$/i);
  if (numbered) {
    return t('camera.numbered', { n: numbered[1] });
  }
  return label;
}
