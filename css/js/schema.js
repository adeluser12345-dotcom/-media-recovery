export const MEDIA_TYPES = Object.freeze({
  IMAGE: 'image',
  VIDEO: 'video',
  AUDIO: 'audio',
});

export const RECOVERY_STATUS = Object.freeze({
  ORPHAN_CACHE: 'orphan_cache',
  HIDDEN_UNINDEXED: 'hidden_unindexed',
  VAULT_ARCHIVED: 'vault_archived',
  EXISTING_IN_GALLERY: 'existing_in_gallery',
});

export const QUALITY_TIER = Object.freeze({
  FULL: 'full',
  THUMBNAIL: 'thumbnail',
  UNKNOWN: 'unknown',
});

export const STATUS_LABELS = Object.freeze({
  [RECOVERY_STATUS.ORPHAN_CACHE]: 'مرشح للحذف (كاش/مصغّرة يتيمة)',
  [RECOVERY_STATUS.HIDDEN_UNINDEXED]: 'مخفي أو غير مفهرس',
  [RECOVERY_STATUS.VAULT_ARCHIVED]: 'محفوظ بسلة التطبيق',
  [RECOVERY_STATUS.EXISTING_IN_GALLERY]: 'موجود حالياً في المعرض',
});

export const QUALITY_LABELS = Object.freeze({
  [QUALITY_TIER.FULL]: 'دقة كاملة',
  [QUALITY_TIER.THUMBNAIL]: 'معاينة مصغّرة',
  [QUALITY_TIER.UNKNOWN]: 'دقة غير محددة',
});

export function createMediaRecord(input) {
  return {
    id: String(input.id),
    name: String(input.name || 'ملف بدون اسم'),
    virtualPath: String(input.virtualPath || ''),
    mediaType: input.mediaType || MEDIA_TYPES.IMAGE,
    detectedExt: String(input.detectedExt || ''),
    mimeType: String(input.mimeType || 'application/octet-stream'),
    sizeBytes: Number(input.sizeBytes || 0),
    width: Number(input.width || 0),
    height: Number(input.height || 0),
    modifiedAt: Number(input.modifiedAt || 0),
    quickHash: String(input.quickHash || ''),
    dHash: String(input.dHash || ''),
    status: input.status || RECOVERY_STATUS.HIDDEN_UNINDEXED,
    quality: input.quality || QUALITY_TIER.UNKNOWN,
    reason: String(input.reason || ''),
    previewUrl: input.previewUrl || '',
    sourceHandle: input.sourceHandle || null,
  };
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 ب';
  const units = ['ب', 'ك.ب', 'م.ب', 'ج.ب'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}
