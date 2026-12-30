import {
  addEntryToGalleryIndex,
  classifyCandidate,
  computeImageDHash,
  computeQuickHash,
  createGalleryIndex,
} from './dedupClassifier.js';
import { inspectFileHeader } from './magicBytes.js';
import { createMediaRecord, MEDIA_TYPES } from './schema.js';

const MIN_CANDIDATE_BYTES = 1024;
const SKIP_DIRS = new Set(['node_modules', '.git']);

function hasNativeAndroidBridge() {
  return Boolean(
    globalThis.AndroidRecoveryBridge &&
      typeof globalThis.AndroidRecoveryBridge.startScan === 'function'
  );
}

export function getRuntimeModeLabel() {
  if (hasNativeAndroidBridge()) {
    return 'وضع أندرويد الأصلي — متصل بمحرك Java';
  }
  return 'وضع المتصفح — جاهز للربط مع محرك Android Java';
}

function getFileExtension(name) {
  const idx = String(name || '').lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

async function readImageDimensions(file, mediaType) {
  if (mediaType !== MEDIA_TYPES.IMAGE || typeof createImageBitmap !== 'function') {
    return { width: 0, height: 0 };
  }
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file);
    return { width: bitmap.width || 0, height: bitmap.height || 0 };
  } catch {
    return { width: 0, height: 0 };
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      bitmap.close();
    }
  }
}

function pickFilesFallback() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.style.display = 'none';

    let settled = false;
    const finish = (entries) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(entries);
    };

    input.addEventListener('change', () => {
      const list = Array.from(input.files || []).map((file) => ({
        file,
        virtualPath: file.webkitRelativePath || file.name,
      }));
      finish(list);
    });

    window.addEventListener('focus', () => {
      setTimeout(() => {
        if (!input.files || input.files.length === 0) {
          finish([]);
        }
      }, 400);
    }, { once: true });

    document.body.appendChild(input);
    input.click();
  });
}

async function walkDirectoryHandle(dirHandle, prefix, out, signal) {
  if (signal && signal.aborted) return;
  let hasNomedia = false;
  const subDirs = [];
  const fileEntries = [];

  for await (const [name, handle] of dirHandle.entries()) {
    if (signal && signal.aborted) return;
    if (name === '.nomedia') {
      hasNomedia = true;
      continue;
    }
    if (handle.kind === 'directory') {
      if (!SKIP_DIRS.has(name)) {
        subDirs.push({ name, handle });
      }
    } else if (handle.kind === 'file') {
      fileEntries.push({ name, handle });
    }
  }

  for (const entry of fileEntries) {
    if (signal && signal.aborted) return;
    const file = await entry.handle.getFile();
    out.push({
      file,
      virtualPath: prefix ? `${prefix}/${entry.name}` : entry.name,
      hasNomedia,
    });
  }

  for (const sub of subDirs) {
    const nextPrefix = prefix ? `${prefix}/${sub.name}` : sub.name;
    await walkDirectoryHandle(sub.handle, nextPrefix, out, signal);
  }
}

async function collectEntriesFromBrowser(signal) {
  if (typeof globalThis.showDirectoryPicker === 'function') {
    try {
      const rootHandle = await globalThis.showDirectoryPicker({ mode: 'read' });
      const entries = [];
      await walkDirectoryHandle(rootHandle, rootHandle.name, entries, signal);
      return entries;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return [];
      }
    }
  }
  const fallback = await pickFilesFallback();
  const nomediaDirs = new Set();
  for (const item of fallback) {
    const parts = item.virtualPath.split('/');
    if (parts[parts.length - 1] === '.nomedia') {
      nomediaDirs.add(parts.slice(0, -1).join('/'));
    }
  }
  return fallback
    .filter((item) => !item.virtualPath.endsWith('/.nomedia') && item.virtualPath !== '.nomedia')
    .map((item) => {
      const parent = item.virtualPath.split('/').slice(0, -1).join('/');
      return {
        file: item.file,
        virtualPath: item.virtualPath,
        hasNomedia: nomediaDirs.has(parent),
      };
    });
}

export class MediaScannerBridge {
  constructor() {
    this.galleryIndex = createGalleryIndex();
    this.indexedCount = 0;
  }

  async indexCurrentGallery({ onProgress, signal } = {}) {
    if (hasNativeAndroidBridge() && typeof globalThis.AndroidRecoveryBridge.indexGallery === 'function') {
      const count = Number(globalThis.AndroidRecoveryBridge.indexGallery() || 0);
      this.indexedCount = count;
      if (onProgress) onProgress({ done: count, total: count, message: `تمت فهرسة ${count} ملفاً من معرض النظام.` });
      return count;
    }

    const entries = await collectEntriesFromBrowser(signal);
    const freshIndex = createGalleryIndex();
    let indexed = 0;

    for (let i = 0; i < entries.length; i += 1) {
      if (signal && signal.aborted) break;
      const { file, virtualPath } = entries[i];
      if (file.size < MIN_CANDIDATE_BYTES) continue;

      const detected = await inspectFileHeader(file);
      if (!detected) continue;

      const quickHash = await computeQuickHash(file);
      const dHash = detected.mediaType === MEDIA_TYPES.IMAGE ? await computeImageDHash(file) : '';
      addEntryToGalleryIndex(freshIndex, { virtualPath, quickHash, dHash });
      indexed += 1;

      if (onProgress) {
        onProgress({
          done: i + 1,
          total: entries.length,
          message: `فهرسة المعرض: ${indexed} وسائط من أصل ${i + 1} ملفاً`,
        });
      }
    }

    this.galleryIndex = freshIndex;
    this.indexedCount = indexed;
    return indexed;
  }

  async startScan({ onItem, onProgress, signal } = {}) {
    if (hasNativeAndroidBridge()) {
      globalThis.__onNativeScanItem = (jsonStr) => {
        try {
          const parsed = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
          if (onItem) onItem(createMediaRecord(parsed));
        } catch {
          // تجاهل السجل التالف
        }
      };
      globalThis.__onNativeScanProgress = (done, total, message) => {
        if (onProgress) onProgress({ done, total, message });
      };
      globalThis.AndroidRecoveryBridge.startScan();
      return;
    }

    const entries = await collectEntriesFromBrowser(signal);
    const seenHashes = new Set();

    for (let i = 0; i < entries.length; i += 1) {
      if (signal && signal.aborted) break;
      const { file, virtualPath, hasNomedia } = entries[i];
      if (file.size < MIN_CANDIDATE_BYTES) {
        if (onProgress) {
          onProgress({ done: i + 1, total: entries.length, message: `فحص الملفات: ${i + 1} / ${entries.length}` });
        }
        continue;
      }

      const detected = await inspectFileHeader(file);
      if (!detected) {
        if (onProgress) {
          onProgress({ done: i + 1, total: entries.length, message: `فحص الملفات: ${i + 1} / ${entries.length}` });
        }
        continue;
      }

      const quickHash = await computeQuickHash(file);
      if (seenHashes.has(quickHash)) {
        if (onProgress) {
          onProgress({ done: i + 1, total: entries.length, message: `تخطّي نسخة مكررة: ${file.name}` });
        }
        continue;
      }
      seenHashes.add(quickHash);

      const dHash = detected.mediaType === MEDIA_TYPES.IMAGE ? await computeImageDHash(file) : '';
      const dims = await readImageDimensions(file, detected.mediaType);
      const currentExt = getFileExtension(file.name);
      const extensionMismatch = !currentExt || currentExt !== detected.ext;

      const classification = classifyCandidate(
        {
          virtualPath,
          mediaType: detected.mediaType,
          sizeBytes: file.size,
          width: dims.width,
          height: dims.height,
          quickHash,
          dHash,
        },
        this.galleryIndex,
        { hasNomedia, extensionMismatch }
      );

      const previewUrl =
        detected.mediaType === MEDIA_TYPES.IMAGE || detected.mediaType === MEDIA_TYPES.VIDEO
          ? URL.createObjectURL(file)
          : '';

      const record = createMediaRecord({
        id: `${quickHash.slice(0, 12)}-${i}`,
        name: file.name,
        virtualPath,
        mediaType: detected.mediaType,
        detectedExt: detected.ext,
        mimeType: detected.mimeType,
        sizeBytes: file.size,
        width: dims.width,
        height: dims.height,
        modifiedAt: file.lastModified || 0,
        quickHash,
        dHash,
        status: classification.status,
        quality: classification.quality,
        reason: classification.reason,
        previewUrl,
        sourceHandle: file,
      });

      if (onItem) onItem(record);
      if (onProgress) {
        onProgress({ done: i + 1, total: entries.length, message: `تم فحص ${i + 1} من ${entries.length} ملفاً` });
      }
    }
  }

  stopScan() {
    if (hasNativeAndroidBridge() && typeof globalThis.AndroidRecoveryBridge.stopScan === 'function') {
      globalThis.AndroidRecoveryBridge.stopScan();
    }
  }

  async restoreRecord(record) {
    if (hasNativeAndroidBridge() && typeof globalThis.AndroidRecoveryBridge.restoreFile === 'function') {
      const ok = Boolean(globalThis.AndroidRecoveryBridge.restoreFile(record.virtualPath, record.detectedExt));
      return { ok, target: ok ? 'Pictures/Recovered' : '' };
    }

    if (!record || !record.sourceHandle) {
      return { ok: false, target: '' };
    }

    const baseName = record.name.replace(/\.[^.]+$/, '') || 'recovered_media';
    const ext = record.detectedExt || 'bin';
    const downloadName = `${baseName}_recovered.${ext}`;
    const url = record.previewUrl || URL.createObjectURL(record.sourceHandle);
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadName;
    document.body.appendChild(link);
    link.click();
    link.remove();

    if (!record.previewUrl) {
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
    return { ok: true, target: downloadName };
  }
}
