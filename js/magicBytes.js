import { MEDIA_TYPES } from './schema.js';

function startsWithBytes(bytes, signature, offset = 0) {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

function readAscii(bytes, start, length) {
  if (bytes.length < start + length) return '';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[start + i]);
  }
  return out;
}

export function detectMagicBytes(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 4) return null;

  // صور JPEG
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return { mediaType: MEDIA_TYPES.IMAGE, ext: 'jpg', mimeType: 'image/jpeg' };
  }

  // صور PNG
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mediaType: MEDIA_TYPES.IMAGE, ext: 'png', mimeType: 'image/png' };
  }

  // صور GIF
  const gifHead = readAscii(bytes, 0, 6);
  if (gifHead === 'GIF87a' || gifHead === 'GIF89a') {
    return { mediaType: MEDIA_TYPES.IMAGE, ext: 'gif', mimeType: 'image/gif' };
  }

  // صور WebP (حاوية RIFF)
  if (readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WEBP') {
    return { mediaType: MEDIA_TYPES.IMAGE, ext: 'webp', mimeType: 'image/webp' };
  }

  // حاويات ISO BMFF (MP4 / MOV / 3GP / HEIC / M4A)
  if (readAscii(bytes, 4, 4) === 'ftyp' && bytes.length >= 12) {
    const brand = readAscii(bytes, 8, 4).toLowerCase();
    if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'mif1' || brand === 'avif') {
      const isAvif = brand === 'avif';
      return {
        mediaType: MEDIA_TYPES.IMAGE,
        ext: isAvif ? 'avif' : 'heic',
        mimeType: isAvif ? 'image/avif' : 'image/heic',
      };
    }
    if (brand === 'm4a ' || brand === 'm4b ') {
      return { mediaType: MEDIA_TYPES.AUDIO, ext: 'm4a', mimeType: 'audio/mp4' };
    }
    if (brand === 'qt  ') {
      return { mediaType: MEDIA_TYPES.VIDEO, ext: 'mov', mimeType: 'video/quicktime' };
    }
    if (brand.startsWith('3gp')) {
      return { mediaType: MEDIA_TYPES.VIDEO, ext: '3gp', mimeType: 'video/3gpp' };
    }
    return { mediaType: MEDIA_TYPES.VIDEO, ext: 'mp4', mimeType: 'video/mp4' };
  }

  // فيديو MKV / WebM (EBML)
  if (startsWithBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    const headerAscii = readAscii(bytes, 0, Math.min(bytes.length, 48)).toLowerCase();
    const isWebm = headerAscii.includes('webm');
    return {
      mediaType: MEDIA_TYPES.VIDEO,
      ext: isWebm ? 'webm' : 'mkv',
      mimeType: isWebm ? 'video/webm' : 'video/x-matroska',
    };
  }

  // فيديو AVI أو صوت WAV (حاوية RIFF)
  if (readAscii(bytes, 0, 4) === 'RIFF') {
    const subType = readAscii(bytes, 8, 4);
    if (subType === 'AVI ') {
      return { mediaType: MEDIA_TYPES.VIDEO, ext: 'avi', mimeType: 'video/x-msvideo' };
    }
    if (subType === 'WAVE') {
      return { mediaType: MEDIA_TYPES.AUDIO, ext: 'wav', mimeType: 'audio/wav' };
    }
  }

  // صوت MP3 (وسم ID3 أو إطار MPEG متزامن)
  if (
    readAscii(bytes, 0, 3) === 'ID3' ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return { mediaType: MEDIA_TYPES.AUDIO, ext: 'mp3', mimeType: 'audio/mpeg' };
  }

  // صوت OGG / Opus
  if (readAscii(bytes, 0, 4) === 'OggS') {
    return { mediaType: MEDIA_TYPES.AUDIO, ext: 'ogg', mimeType: 'audio/ogg' };
  }

  // صوت FLAC
  if (readAscii(bytes, 0, 4) === 'fLaC') {
    return { mediaType: MEDIA_TYPES.AUDIO, ext: 'flac', mimeType: 'audio/flac' };
  }

  return null;
}

export async function inspectFileHeader(blob, headerLength = 64) {
  const slice = blob.slice(0, headerLength);
  const buffer = await slice.arrayBuffer();
  return detectMagicBytes(buffer);
}
