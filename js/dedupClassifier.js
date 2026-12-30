import { MEDIA_TYPES, QUALITY_TIER, RECOVERY_STATUS } from './schema.js';

const QUICK_HASH_SLICE_BYTES = 64 * 1024;
const DHASH_MAX_DISTANCE = 6;
const CACHE_PATH_PATTERN = /(^|\/)(\.thumbnails|thumbnails?|cache|\.cache|\.trash|trashed)(\/|$)/i;
const HIDDEN_PATH_PATTERN = /(^|\/)\.[^/]+/;

function normalizePath(path) {
  return String(path || '').replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
}

function bufferToHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function computeQuickHash(blob) {
  const head = blob.slice(0, Math.min(blob.size, QUICK_HASH_SLICE_BYTES));
  const headBytes = new Uint8Array(await head.arrayBuffer());
  const sizeTag = new TextEncoder().encode(`|${blob.size}|`);
  const combined = new Uint8Array(headBytes.length + sizeTag.length);
  combined.set(headBytes, 0);
  combined.set(sizeTag, headBytes.length);

  if (globalThis.crypto && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', combined);
    return bufferToHex(digest);
  }

  let hash = 2166136261;
  for (let i = 0; i < combined.length; i += 1) {
    hash ^= combined[i];
    hash = Math.imul(hash, 16777619);
  }
  return `${(hash >>> 0).toString(16).padStart(8, '0')}-${blob.size}`;
}

export async function computeImageDHash(blob) {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return '';
  }
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = 9;
    canvas.height = 8;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return '';
    ctx.drawImage(bitmap, 0, 0, 9, 8);
    const pixels = ctx.getImageData(0, 0, 9, 8).data;

    let bits = '';
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const leftIdx = (y * 9 + x) * 4;
        const rightIdx = (y * 9 + x + 1) * 4;
        const leftGray = pixels[leftIdx] * 0.299 + pixels[leftIdx + 1] * 0.587 + pixels[leftIdx + 2] * 0.114;
        const rightGray = pixels[rightIdx] * 0.299 + pixels[rightIdx + 1] * 0.587 + pixels[rightIdx + 2] * 0.114;
        bits += leftGray > rightGray ? '1' : '0';
      }
    }

    let hex = '';
    for (let i = 0; i < 64; i += 4) {
      hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    }
    return hex;
  } catch {
    return '';
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

export function hammingDistanceHex(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== hexB.length) return Number.POSITIVE_INFINITY;
  let distance = 0;
  for (let i = 0; i < hexA.length; i += 1) {
    let xor = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    while (xor > 0) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}

export function createGalleryIndex() {
  return {
    paths: new Set(),
    quickHashes: new Set(),
    dHashes: [],
  };
}

export function addEntryToGalleryIndex(index, entry) {
  if (entry.virtualPath) {
    index.paths.add(normalizePath(entry.virtualPath));
  }
  if (entry.quickHash) {
    index.quickHashes.add(entry.quickHash);
  }
  if (entry.dHash) {
    index.dHashes.push(entry.dHash);
  }
}

export function inferQualityTier({ mediaType, width, height, sizeBytes, virtualPath }) {
  const path = normalizePath(virtualPath);
  if (CACHE_PATH_PATTERN.test(path)) {
    return QUALITY_TIER.THUMBNAIL;
  }
  if (mediaType === MEDIA_TYPES.IMAGE && width > 0 && height > 0) {
    const maxSide = Math.max(width, height);
    if (maxSide <= 512 && sizeBytes < 120 * 1024) {
      return QUALITY_TIER.THUMBNAIL;
    }
    return QUALITY_TIER.FULL;
  }
  if (sizeBytes >= 150 * 1024) {
    return QUALITY_TIER.FULL;
  }
  return QUALITY_TIER.UNKNOWN;
}

function matchesGalleryVisually(index, dHash) {
  if (!dHash || index.dHashes.length === 0) return false;
  for (let i = 0; i < index.dHashes.length; i += 1) {
    if (hammingDistanceHex(dHash, index.dHashes[i]) <= DHASH_MAX_DISTANCE) {
      return true;
    }
  }
  return false;
}

export function classifyCandidate(candidate, galleryIndex, context = {}) {
  const normPath = normalizePath(candidate.virtualPath);
  const inCacheDir = CACHE_PATH_PATTERN.test(normPath);
  const inHiddenDir = HIDDEN_PATH_PATTERN.test(normPath) || Boolean(context.hasNomedia);
  const quality = inferQualityTier(candidate);

  if (candidate.fromAppVault) {
    return {
      status: RECOVERY_STATUS.VAULT_ARCHIVED,
      quality,
      reason: 'محفوظ مسبقاً داخل سلة التطبيق الوقائية',
    };
  }

  if (galleryIndex.paths.has(normPath) || (candidate.quickHash && galleryIndex.quickHashes.has(candidate.quickHash))) {
    return {
      status: RECOVERY_STATUS.EXISTING_IN_GALLERY,
      quality,
      reason: 'مطابق بالمسار أو البصمة لملف موجود حالياً في المعرض',
    };
  }

  if (candidate.mediaType === MEDIA_TYPES.IMAGE && matchesGalleryVisually(galleryIndex, candidate.dHash)) {
    return {
      status: RECOVERY_STATUS.EXISTING_IN_GALLERY,
      quality,
      reason: 'صورة مصغّرة أو نسخة مطابقة بصرياً لصورة موجودة في المعرض',
    };
  }

  if (inCacheDir || quality === QUALITY_TIER.THUMBNAIL) {
    return {
      status: RECOVERY_STATUS.ORPHAN_CACHE,
      quality: QUALITY_TIER.THUMBNAIL,
      reason: 'نسخة كاش أو صورة مصغّرة بلا أصل مطابق في المعرض',
    };
  }

  if (inHiddenDir || context.extensionMismatch) {
    return {
      status: RECOVERY_STATUS.HIDDEN_UNINDEXED,
      quality,
      reason: context.extensionMismatch
        ? 'ملف وسائط حقيقي بامتداد متغيّر أو مفقود'
        : 'ملف داخل مجلد مخفي أو يحتوي على .nomedia',
    };
  }

  return {
    status: RECOVERY_STATUS.HIDDEN_UNINDEXED,
    quality,
    reason: 'غير مفهرس ضمن قائمة المعرض الحالية',
  };
}
