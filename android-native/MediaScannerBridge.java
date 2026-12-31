package com.example.mediarecovery;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.graphics.BitmapFactory;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import android.graphics.Bitmap;
import android.media.ThumbnailUtils;
import android.os.Build;
import android.util.Base64;
import android.util.Size;
import java.io.ByteArrayOutputStream;
import android.content.ContentValues;
import java.io.OutputStream;

public class MediaScannerBridge {
    private static final int QUICK_HASH_BYTES = 64 * 1024;
    private static final long MIN_BYTES = 1024L;

    private final Context context;
    private final WebView webView;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean stopFlag = new AtomicBoolean(false);
    private final Set<String> galleryPaths = ConcurrentHashMap.newKeySet();
    private final Set<String> galleryHashes = ConcurrentHashMap.newKeySet();

    public MediaScannerBridge(Context context, WebView webView) {
        this.context = context.getApplicationContext();
        this.webView = webView;
    }

    @JavascriptInterface
    public int indexGallery() {
        galleryPaths.clear();
        galleryHashes.clear();
        ContentResolver resolver = context.getContentResolver();
        Uri[] collections = new Uri[] {
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        };
        String[] projection = new String[] { MediaStore.MediaColumns.DATA };

        int count = 0;
        for (Uri uri : collections) {
            try (Cursor cursor = resolver.query(uri, projection, null, null, null)) {
                if (cursor == null) continue;
                int dataIdx = cursor.getColumnIndex(MediaStore.MediaColumns.DATA);
                while (cursor.moveToNext()) {
                    if (dataIdx < 0) continue;
                    String path = cursor.getString(dataIdx);
                    if (path == null || path.isEmpty()) continue;
                    if (galleryPaths.add(path.toLowerCase(Locale.ROOT))) {
                        count++;
                    }
                }
            } catch (Exception ignored) {
            }
        }
        return count;
    }

    @JavascriptInterface
    public void startScan() {
        stopFlag.set(false);
        emitProgress(0, 100, "جارٍ بدء فحص التخزين المشترك...");
        executor.execute(() -> {
            if (galleryPaths.isEmpty()) {
                emitProgress(0, 100, "جارٍ فهرسة مسارات المعرض للمقارنة...");
                indexGallery();
            }
            File root = Environment.getExternalStorageDirectory();
            int[] counter = new int[] { 0, 0 };
            scanDirectory(root, false, counter);
            String endMsg = stopFlag.get()
                ? "تم إيقاف الفحص عند " + counter[0] + " ملف (" + counter[1] + " ملف وسائط)."
                : "انتهى فحص التخزين المشترك: " + counter[1] + " ملف وسائط.";
            emitProgress(counter[0], Math.max(counter[0], 1), endMsg);
        });
    }

    @JavascriptInterface
    public void stopScan() {
        stopFlag.set(true);
    }

        private volatile String lastRestoreError = "";

    @JavascriptInterface
    public String getLastRestoreError() {
        return lastRestoreError;
    }

    @JavascriptInterface
    public boolean restoreFile(String sourcePath, String detectedExt) {
        lastRestoreError = "";
        if (sourcePath == null || sourcePath.isEmpty()) {
            lastRestoreError = "مسار الملف المصدر فارغ.";
            return false;
        }
        File src = new File(sourcePath);
        if (!src.isFile() || !src.canRead()) {
            lastRestoreError = "تعذّر قراءة الملف المصدر؛ تأكد من منح صلاحية الوصول إلى جميع الملفات.";
            return false;
        }

        String ext = (detectedExt == null || detectedExt.isEmpty())
            ? "jpg"
            : detectedExt.toLowerCase(Locale.ROOT).replace(".", "");
        String mime = "application/octet-stream";
        String baseFolder = Environment.DIRECTORY_PICTURES;
        Uri collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;

        if ("jpg".equals(ext) || "jpeg".equals(ext)) {
            mime = "image/jpeg";
        } else if ("png".equals(ext)) {
            mime = "image/png";
        } else if ("webp".equals(ext)) {
            mime = "image/webp";
        } else if ("mp4".equals(ext)) {
            mime = "video/mp4";
            baseFolder = Environment.DIRECTORY_MOVIES;
            collection = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
        } else if ("mp3".equals(ext)) {
            mime = "audio/mpeg";
            baseFolder = Environment.DIRECTORY_MUSIC;
            collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        }

        String base = src.getName().replaceAll("\\.[^.]+$", "");
        if (base.isEmpty()) base = "recovered_media";
        String fileName = base + "_" + System.currentTimeMillis() + "." + ext;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = context.getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, baseFolder + "/Recovered");
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri itemUri = null;
            try {
                itemUri = resolver.insert(collection, values);
                if (itemUri == null) {
                    throw new IllegalStateException("تعذّر إنشاء سجل الملف في MediaStore.");
                }
                try (InputStream in = new FileInputStream(src);
                     OutputStream out = resolver.openOutputStream(itemUri)) {
                    if (out == null) {
                        throw new IllegalStateException("تعذّر فتح مجرى الكتابة.");
                    }
                    byte[] buf = new byte[16 * 1024];
                    int len;
                    while ((len = in.read(buf)) > 0) {
                        out.write(buf, 0, len);
                    }
                }
                ContentValues ready = new ContentValues();
                ready.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(itemUri, ready, null, null);
                return true;
            } catch (Exception e) {
                if (itemUri != null) {
                    try {
                        resolver.delete(itemUri, null, null);
                    } catch (Exception ignored) {
                    }
                }
                lastRestoreError = e.getMessage() != null ? e.getMessage() : "فشل الحفظ عبر MediaStore.";
                return false;
            }
        }

        File targetDir = new File(
            Environment.getExternalStoragePublicDirectory(baseFolder),
            "Recovered"
        );
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            lastRestoreError = "تعذّر إنشاء مجلد Recovered.";
            return false;
        }
        File dst = new File(targetDir, fileName);
        try (InputStream in = new FileInputStream(src);
             FileOutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[16 * 1024];
            int len;
            while ((len = in.read(buf)) > 0) {
                out.write(buf, 0, len);
            }
            MediaScannerConnection.scanFile(
                context,
                new String[] { dst.getAbsolutePath() },
                new String[] { mime },
                null
            );
            return true;
        } catch (Exception e) {
            lastRestoreError = e.getMessage() != null ? e.getMessage() : "فشل نسخ الملف.";
            return false;
        }
    }

    private void scanDirectory(File dir, boolean parentNomedia, int[] counter) {
        if (stopFlag.get() || dir == null || !dir.isDirectory()) return;
        String lowerName = dir.getName().toLowerCase(Locale.ROOT);
        if (lowerName.equals("data") || lowerName.equals("obb")) {
            File parent = dir.getParentFile();
            if (parent != null && parent.getName().equalsIgnoreCase("Android")) return;
        }

        File[] children = dir.listFiles();
        if (children == null) return;

        boolean hasNomedia = parentNomedia;
        for (File child : children) {
            if (child.getName().equals(".nomedia")) {
                hasNomedia = true;
                break;
            }
        }

        for (File child : children) {
            if (stopFlag.get()) return;
            if (child.isDirectory()) {
                scanDirectory(child, hasNomedia, counter);
            } else if (child.isFile() && child.length() >= MIN_BYTES) {
                counter[0] += 1;
                if (counter[0] % 25 == 0) {
                    emitProgress(counter[0], counter[0] + 50, "تم فحص " + counter[0] + " ملفاً...");
                }

                String[] magic = detectMagic(child);
                if (magic == null) continue;

                String path = child.getAbsolutePath();
                String lowerPath = path.toLowerCase(Locale.ROOT);
                String hash = computeQuickHash(child);
                boolean inGallery = galleryPaths.contains(lowerPath)
                    || (!hash.isEmpty() && galleryHashes.contains(hash));
                boolean inCache = lowerPath.contains(".thumbnails")
                    || lowerPath.contains("/cache/")
                    || lowerPath.contains("/.cache/")
                    || lowerPath.contains("/.trash");

                String status = inGallery
                    ? "existing_in_gallery"
                    : (inCache ? "orphan_cache" : "hidden_unindexed");
                String reason = inGallery
                    ? "مطابق بالمسار أو البصمة لملف موجود حالياً في المعرض"
                    : (inCache
                        ? "نسخة كاش أو صورة مصغّرة بلا أصل مطابق في المعرض"
                        : (hasNomedia ? "ملف داخل مجلد يحتوي على .nomedia" : "ملف مخفي أو غير مفهرس"));

                int width = 0;
                int height = 0;
                if ("image".equals(magic[0])) {
                    BitmapFactory.Options opts = new BitmapFactory.Options();
                    opts.inJustDecodeBounds = true;
                    BitmapFactory.decodeFile(path, opts);
                    width = Math.max(0, opts.outWidth);
                    height = Math.max(0, opts.outHeight);
                }

                String quality = (inCache || (width > 0 && Math.max(width, height) <= 512 && child.length() < 120 * 1024))
                    ? "thumbnail"
                    : "full";

                try {
                    JSONObject item = new JSONObject();
                    item.put("id", hash.substring(0, Math.min(12, hash.length())) + "-" + counter[0]);
                    item.put("name", child.getName());
                    item.put("virtualPath", path);
                    item.put("mediaType", magic[0]);
                    item.put("detectedExt", magic[1]);
                    item.put("mimeType", magic[2]);
                    item.put("sizeBytes", child.length());
                    item.put("width", width);
                    item.put("height", height);
                    item.put("modifiedAt", child.lastModified());
                    item.put("quickHash", hash);
                    item.put("status", status);
                    item.put("quality", quality);
                    item.put("reason", reason);
                    item.put("previewUrl", "");
                    counter[1] += 1;
                    emitItem(item.toString());
                } catch (Exception ignored) {
                }
            }
        }
    }

    private String[] detectMagic(File file) {
        byte[] b = new byte[32];
        int n;
        try (InputStream in = new FileInputStream(file)) {
            n = in.read(b);
        } catch (Exception e) {
            return null;
        }
        if (n < 4) return null;
        if ((b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD8 && (b[2] & 0xFF) == 0xFF) {
            return new String[] { "image", "jpg", "image/jpeg" };
        }
        if ((b[0] & 0xFF) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G') {
            return new String[] { "image", "png", "image/png" };
        }
        if (n >= 12 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F'
            && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') {
            return new String[] { "image", "webp", "image/webp" };
        }
                if (n >= 12 && b[4] == 'f' && b[5] == 't' && b[6] == 'y' && b[7] == 'p') {
            return new String[] { "video", "mp4", "video/mp4" };
        }
        if ((b[0] == 'I' && b[1] == 'D' && b[2] == '3')
            || ((b[0] & 0xFF) == 0xFF && (b[1] & 0xE0) == 0xE0)) {
            return new String[] { "audio", "mp3", "audio/mpeg" };
        }
        return null;
    }

    private String computeQuickHash(File file) {
        try (InputStream in = new FileInputStream(file)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[8192];
            int total = 0;
            while (total < QUICK_HASH_BYTES) {
                int toRead = Math.min(buf.length, QUICK_HASH_BYTES - total);
                int read = in.read(buf, 0, toRead);
                if (read <= 0) break;
                md.update(buf, 0, read);
                total += read;
            }
            md.update(("|" + file.length() + "|").getBytes(StandardCharsets.UTF_8));
            byte[] digest = md.digest();
            StringBuilder sb = new StringBuilder(digest.length * 2);
            for (byte x : digest) {
                sb.append(String.format(Locale.ROOT, "%02x", x & 0xFF));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    private void emitItem(String json) {
        String quoted = JSONObject.quote(json);
        webView.post(() -> webView.evaluateJavascript(
            "if(window.__onNativeScanItem){window.__onNativeScanItem(" + quoted + ");}",
            null
        ));
    }

    private void emitProgress(int done, int total, String message) {
        String quotedMsg = JSONObject.quote(message);
        webView.post(() -> webView.evaluateJavascript(
            "if(window.__onNativeScanProgress){window.__onNativeScanProgress("
                + done + "," + total + "," + quotedMsg + ");}",
            null
        ));
    }
        @JavascriptInterface
    public String getThumbnail(String path, String mediaType) {
        if (path == null || path.isEmpty()) return "";
        File file = new File(path);
        if (!file.isFile()) return "";

        Bitmap bmp = null;
        try {
            if ("video".equals(mediaType)) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    bmp = ThumbnailUtils.createVideoThumbnail(file, new Size(200, 200), null);
                } else {
                    bmp = ThumbnailUtils.createVideoThumbnail(
                        path,
                        MediaStore.Images.Thumbnails.MINI_KIND
                    );
                }
            } else if ("image".equals(mediaType)) {
                BitmapFactory.Options bounds = new BitmapFactory.Options();
                bounds.inJustDecodeBounds = true;
                BitmapFactory.decodeFile(path, bounds);
                int maxSide = Math.max(bounds.outWidth, bounds.outHeight);
                int sample = 1;
                while (maxSide / sample > 320) {
                    sample *= 2;
                }
                BitmapFactory.Options opts = new BitmapFactory.Options();
                opts.inSampleSize = sample;
                bmp = BitmapFactory.decodeFile(path, opts);
            }
            if (bmp == null) return "";

            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 70, out);
            bmp.recycle();
            return "data:image/jpeg;base64,"
                + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            if (bmp != null && !bmp.isRecycled()) bmp.recycle();
            return "";
        }
    }
}

