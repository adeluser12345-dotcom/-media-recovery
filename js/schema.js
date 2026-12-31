export const MEDIA_TYPES = {
  IMAGE: 'image',
  VIDEO: 'video',
  AUDIO: 'audio',
};

export const RECOVERY_STATUS = {
  ORPHAN_CACHE: 'orphan_cache',
  HIDDEN_UNINDEXED: 'hidden_unindexed',
  VAULT_ARCHIVED: 'vault_archived',
  EXISTING_IN_GALLERY: 'existing_in_gallery',
};

export const QUALITY_TIER = {
  FULL: 'full',
  THUMBNAIL: 'thumbnail',
  UNKNOWN: 'unknown',
};

export const STATUS_LABELS = {
  [RECOVERY_STATUS.ORPHAN_CACHE]: 'كاش / مصغّرات يتيمة',
  [RECOVERY_STATUS.HIDDEN_UNINDEXED]: 'مخفي / غير مفهرس',
  [RECOVERY_STATUS.VAULT_ARCHIVED]: 'سلة التطبيق الوقائية',
  [RECOVERY_STATUS.EXISTING_IN_GALLERY]: 'موجود في المعرض',
};

export const QUALITY_LABELS = {
  [QUALITY_TIER.FULL]: 'دقة كاملة',
  [QUALITY_TIER.THUMBNAIL]: 'صورة مصغّرة',
  [QUALITY_TIER.UNKNOWN]: 'غير محدد',
};

export function createMediaRecord(input = {}) {
  return {
    id: String(input.id || ''),
    name: String(input.name || 'ملف وسائط'),
    virtualPath: String(input.virtualPath || ''),
    mediaType: input.mediaType || MEDIA_TYPES.IMAGE,
    detectedExt: String(input.detectedExt || ''),
    mimeType: String(input.mimeType || ''),
    sizeBytes: Number(input.sizeBytes || 0),
    width: Number(input.width || 0),
    height: Number(input.height || 0),
    modifiedAt: Number(input.modifiedAt || 0),
    quickHash: String(input.quickHash || ''),
    dHash: String(input.dHash || ''),
    status: input.status || RECOVERY_STATUS.HIDDEN_UNINDEXED,
    quality: input.quality || QUALITY_TIER.UNKNOWN,
    reason: String(input.reason || ''),
    previewUrl: String(input.previewUrl || ''),
    sourceHandle: input.sourceHandle || null,
  };
}

export function formatBytes(bytes) {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  if (num < 1024 * 1024 * 1024) return `${(num / (1024 * 1024)).toFixed(1)} MB`;
  return `${(num / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
