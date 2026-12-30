import { getRuntimeModeLabel, MediaScannerBridge } from './scannerBridge.js';
import {
  formatBytes,
  MEDIA_TYPES,
  QUALITY_LABELS,
  RECOVERY_STATUS,
  STATUS_LABELS,
} from './schema.js';

const PAGE_SIZE = 40;

const bridge = new MediaScannerBridge();
const state = {
  records: [],
  activeStatus: RECOVERY_STATUS.ORPHAN_CACHE,
  mediaType: 'all',
  quality: 'all',
  visibleLimit: PAGE_SIZE,
  selectedIds: new Set(),
  scanning: false,
  abortController: null,
  activeModalId: null,
};

const el = {
  envBadge: document.getElementById('envBadge'),
  btnIndexGallery: document.getElementById('btnIndexGallery'),
  btnStartScan: document.getElementById('btnStartScan'),
  btnStopScan: document.getElementById('btnStopScan'),
  statusText: document.getElementById('statusText'),
  progressFill: document.getElementById('progressFill'),
  statOrphan: document.getElementById('statOrphan'),
  statHidden: document.getElementById('statHidden'),
  statVault: document.getElementById('statVault'),
  statExisting: document.getElementById('statExisting'),
  tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
  filterMediaType: document.getElementById('filterMediaType'),
  filterQuality: document.getElementById('filterQuality'),
  btnSelectVisible: document.getElementById('btnSelectVisible'),
  btnClearSelection: document.getElementById('btnClearSelection'),
  mediaGrid: document.getElementById('mediaGrid'),
  btnLoadMore: document.getElementById('btnLoadMore'),
  selectionSummary: document.getElementById('selectionSummary'),
  btnRestoreSelected: document.getElementById('btnRestoreSelected'),
  detailModal: document.getElementById('detailModal'),
  modalTitle: document.getElementById('modalTitle'),
  modalPreviewWrap: document.getElementById('modalPreviewWrap'),
  modalMeta: document.getElementById('modalMeta'),
  btnModalRestore: document.getElementById('btnModalRestore'),
  btnModalClose: document.getElementById('btnModalClose'),
};

function setBusy(busy) {
  state.scanning = busy;
  el.btnIndexGallery.disabled = busy;
  el.btnStartScan.disabled = busy;
  el.btnStopScan.disabled = !busy;
}

function updateProgress({ done = 0, total = 0, message = '' }) {
  if (message) el.statusText.textContent = message;
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  el.progressFill.style.width = `${pct}%`;
}

function getFilteredRecords() {
  return state.records.filter((item) => {
    if (item.status !== state.activeStatus) return false;
    if (state.mediaType !== 'all' && item.mediaType !== state.mediaType) return false;
    if (state.quality !== 'all' && item.quality !== state.quality) return false;
    return true;
  });
}

function updateStats() {
  const counts = {
    [RECOVERY_STATUS.ORPHAN_CACHE]: 0,
    [RECOVERY_STATUS.HIDDEN_UNINDEXED]: 0,
    [RECOVERY_STATUS.VAULT_ARCHIVED]: 0,
    [RECOVERY_STATUS.EXISTING_IN_GALLERY]: 0,
  };
  for (const rec of state.records) {
    if (counts[rec.status] !== undefined) counts[rec.status] += 1;
  }
  el.statOrphan.textContent = String(counts[RECOVERY_STATUS.ORPHAN_CACHE]);
  el.statHidden.textContent = String(counts[RECOVERY_STATUS.HIDDEN_UNINDEXED]);
  el.statVault.textContent = String(counts[RECOVERY_STATUS.VAULT_ARCHIVED]);
  el.statExisting.textContent = String(counts[RECOVERY_STATUS.EXISTING_IN_GALLERY]);
}

function updateSelectionBar() {
  const count = state.selectedIds.size;
  el.selectionSummary.textContent = `المحدد: ${count} ملف`;
  el.btnRestoreSelected.disabled = count === 0;
}

function buildPreviewNode(record, forModal = false) {
  const cls = forModal ? 'modal-preview' : '';
  if (record.mediaType === MEDIA_TYPES.IMAGE && record.previewUrl) {
    const img = document.createElement('img');
    img.src = record.previewUrl;
    img.alt = record.name;
    img.loading = 'lazy';
    if (cls) img.className = cls;
    return img;
  }
  if (record.mediaType === MEDIA_TYPES.VIDEO && record.previewUrl) {
    const video = document.createElement('video');
    video.src = record.previewUrl;
    video.muted = true;
    video.preload = 'metadata';
    if (forModal) video.controls = true;
    if (cls) video.className = cls;
    return video;
  }
  const placeholder = document.createElement('span');
  placeholder.className = 'card-meta';
  placeholder.textContent = record.mediaType === MEDIA_TYPES.AUDIO ? 'ملف صوتي' : 'معاينة غير متاحة';
  return placeholder;
}

function renderGrid() {
  updateStats();
  updateSelectionBar();

  const filtered = getFilteredRecords();
  const visible = filtered.slice(0, state.visibleLimit);
  el.mediaGrid.textContent = '';

  if (visible.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'لا توجد ملفات مطابقة لهذا التصنيف حالياً.';
    el.mediaGrid.appendChild(empty);
    el.btnLoadMore.hidden = true;
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const rec of visible) {
    const card = document.createElement('article');
    card.className = `media-card${state.selectedIds.has(rec.id) ? ' selected' : ''}`;

    const thumbBox = document.createElement('div');
    thumbBox.className = 'thumb-box';
    thumbBox.appendChild(buildPreviewNode(rec, false));
    thumbBox.addEventListener('click', (event) => {
      if (event.target.tagName !== 'INPUT') openModal(rec.id);
    });

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'pick-box';
    checkbox.checked = state.selectedIds.has(rec.id);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) state.selectedIds.add(rec.id);
      else state.selectedIds.delete(rec.id);
      card.classList.toggle('selected', checkbox.checked);
      updateSelectionBar();
    });
    thumbBox.appendChild(checkbox);

    const body = document.createElement('div');
    body.className = 'card-body';

    const title = document.createElement('div');
    title.className = 'card-title';
    title.textContent = rec.name;

    const badge = document.createElement('span');
    badge.className = `badge badge-${rec.status}`;
    badge.textContent = QUALITY_LABELS[rec.quality] || 'غير محدد';

    const dims = rec.width > 0 && rec.height > 0 ? ` • ${rec.width}×${rec.height}` : '';
    const meta = document.createElement('div');
    meta.className = 'card-meta';
    meta.textContent = `${rec.detectedExt.toUpperCase()} • ${formatBytes(rec.sizeBytes)}${dims}`;

    body.append(title, badge, meta);
    card.append(thumbBox, body);
    fragment.appendChild(card);
  }

  el.mediaGrid.appendChild(fragment);
  el.btnLoadMore.hidden = filtered.length <= state.visibleLimit;
}

function openModal(recordId) {
  const rec = state.records.find((item) => item.id === recordId);
  if (!rec) return;
  state.activeModalId = rec.id;
  el.modalTitle.textContent = rec.name;
  el.modalPreviewWrap.textContent = '';
  el.modalPreviewWrap.appendChild(buildPreviewNode(rec, true));
  const dims = rec.width > 0 && rec.height > 0 ? `${rec.width}×${rec.height}` : 'غير متاح';
  el.modalMeta.textContent =
    `الحالة: ${STATUS_LABELS[rec.status]} | الدقة: ${QUALITY_LABELS[rec.quality]} | ` +
    `الأبعاد: ${dims} | الحجم: ${formatBytes(rec.sizeBytes)} | السبب: ${rec.reason}`;
  el.detailModal.classList.add('open');
}

function closeModal() {
  state.activeModalId = null;
  el.modalPreviewWrap.textContent = '';
  el.detailModal.classList.remove('open');
}

function releasePreviewUrls() {
  for (const rec of state.records) {
    if (rec.previewUrl && rec.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(rec.previewUrl);
    }
  }
}

el.envBadge.textContent = getRuntimeModeLabel();

el.btnIndexGallery.addEventListener('click', async () => {
  state.abortController = new AbortController();
  setBusy(true);
  updateProgress({ done: 0, total: 100, message: 'اختر مجلد المعرض الحالي لبناء فهرس المقارنة...' });
  try {
    const count = await bridge.indexCurrentGallery({
      onProgress: updateProgress,
      signal: state.abortController.signal,
    });
    updateProgress({
      done: 100,
      total: 100,
      message: `اكتملت فهرسة المعرض: ${count} ملفاً مرجعياً للمقارنة.`,
    });
  } finally {
    setBusy(false);
  }
});

el.btnStartScan.addEventListener('click', async () => {
  releasePreviewUrls();
  state.records = [];
  state.selectedIds.clear();
  state.visibleLimit = PAGE_SIZE;
  renderGrid();

  state.abortController = new AbortController();
  setBusy(true);
  updateProgress({ done: 0, total: 100, message: 'جارٍ فحص الملفات ومقارنتها بفهرس المعرض...' });

  try {
    await bridge.startScan({
      onItem: (record) => {
        state.records.push(record);
        if (state.records.length % 10 === 1) renderGrid();
      },
      onProgress: updateProgress,
      signal: state.abortController.signal,
    });
    renderGrid();
    updateProgress({
      done: 100,
      total: 100,
      message: `انتهى الفحص: تم تحليل وتصنيف ${state.records.length} ملف وسائط.`,
    });
  } finally {
    setBusy(false);
  }
});

el.btnStopScan.addEventListener('click', () => {
  if (state.abortController) state.abortController.abort();
  bridge.stopScan();
  el.statusText.textContent = 'تم إيقاف الفحص.';
});

for (const btn of el.tabButtons) {
  btn.addEventListener('click', () => {
    state.activeStatus = btn.dataset.status;
    state.visibleLimit = PAGE_SIZE;
    for (const tab of el.tabButtons) {
      const isActive = tab === btn;
      tab.classList.toggle('active', isActive);
      tab.setAttribute('aria-selected', String(isActive));
    }
    renderGrid();
  });
}

el.filterMediaType.addEventListener('change', () => {
  state.mediaType = el.filterMediaType.value;
  state.visibleLimit = PAGE_SIZE;
  renderGrid();
});

el.filterQuality.addEventListener('change', () => {
  state.quality = el.filterQuality.value;
  state.visibleLimit = PAGE_SIZE;
  renderGrid();
});

el.btnLoadMore.addEventListener('click', () => {
  state.visibleLimit += PAGE_SIZE;
  renderGrid();
});

el.btnSelectVisible.addEventListener('click', () => {
  const visible = getFilteredRecords().slice(0, state.visibleLimit);
  for (const rec of visible) state.selectedIds.add(rec.id);
  renderGrid();
});

el.btnClearSelection.addEventListener('click', () => {
  state.selectedIds.clear();
  renderGrid();
});

el.btnRestoreSelected.addEventListener('click', async () => {
  const chosen = state.records.filter((rec) => state.selectedIds.has(rec.id));
  let restored = 0;
  for (const rec of chosen) {
    const res = await bridge.restoreRecord(rec);
    if (res.ok) restored += 1;
  }
  el.statusText.textContent = `تمت استعادة ${restored} من أصل ${chosen.length} ملفاً.`;
});

el.btnModalRestore.addEventListener('click', async () => {
  const rec = state.records.find((item) => item.id === state.activeModalId);
  if (!rec) return;
  const res = await bridge.restoreRecord(rec);
  el.statusText.textContent = res.ok ? `تمت استعادة الملف: ${res.target}` : 'تعذرت استعادة الملف.';
});

el.btnModalClose.addEventListener('click', closeModal);
el.detailModal.addEventListener('click', (event) => {
  if (event.target === el.detailModal) closeModal();
});
