package io.github.tharunstryker.pestle;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import net.zetetic.database.sqlcipher.SQLiteDatabase;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "Pestle")
public class Pestle extends Plugin {
    static {
        System.loadLibrary("sqlcipher");
    }

    private static final String PREFS = "pestle_prefs";
    private static final String BIO_PREFS = "pestle_bio";
    private static final String KEY_ALIAS = "pestle_bio_aes_gcm_v1";
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private SQLiteDatabase db;
    private String openJarName;
    private String openPassword;

    private File jarsDir() {
        File dir = new File(getContext().getFilesDir(), "jars");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File snapshotsDir(String name) {
        File dir = new File(new File(getContext().getFilesDir(), "snapshots"), name);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File jarFile(String name) {
        if (name == null || !name.matches("[A-Za-z0-9_-]{1,40}")) {
            throw new IllegalArgumentException("Use 1-40 letters, numbers, - or _ for jar names.");
        }
        return new File(jarsDir(), name + ".db");
    }

    private SQLiteDatabase openSqlCipher(File f, String pw) {
        return SQLiteDatabase.openOrCreateDatabase(f, pw, null, null, null);
    }

    private String sqlQuote(String s) {
        return "'" + (s == null ? "" : s.replace("'", "''")) + "'";
    }

    private void copyStream(InputStream in, OutputStream out) throws IOException {
        try (InputStream i = in; OutputStream o = out) {
            byte[] buf = new byte[16384];
            int n;
            while ((n = i.read(buf)) > 0) o.write(buf, 0, n);
            o.flush();
        }
    }

    private void copyFile(File src, File dst) throws IOException {
        copyStream(new FileInputStream(src), new FileOutputStream(dst));
    }

    private void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) {
                for (File k : kids) deleteRecursive(k);
            }
        }
        f.delete();
    }

    private synchronized void shut() {
        if (db != null) {
            try {
                while (db.inTransaction()) db.endTransaction();
            } catch (Exception ignored) {
            }
            try {
                db.close();
            } catch (Exception ignored) {
            }
            db = null;
        }
        openJarName = null;
        openPassword = null;
    }

    private void execSqlCipherExport(SQLiteDatabase target, String sql) {
        try {
            target.rawExecSQL(sql);
        } catch (Exception e) {
            // Handle older sqlcipher-android quirk where SELECT sqlcipher_export throws despite succeeding
            String msg = e.getMessage() == null ? "" : e.getMessage();
            if (!msg.contains("rawQuery")) throw e;
        }
    }

    private void verifyEncryptedPassword(File f, String pw) throws Exception {
        File probe = new File(getContext().getCacheDir(), "probe_" + System.currentTimeMillis() + ".db");
        try {
            copyFile(f, probe);
            SQLiteDatabase p = openSqlCipher(probe, pw);
            try (Cursor q = p.rawQuery("SELECT count(*) FROM sqlite_master", new String[0])) {
                q.moveToFirst();
            } finally {
                p.close();
            }
        } catch (Exception e) {
            throw new Exception("Wrong password, or not an encrypted Pestle database.");
        } finally {
            probe.delete();
        }
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private SharedPreferences bioPrefs() {
        return getContext().getSharedPreferences(BIO_PREFS, Context.MODE_PRIVATE);
    }

    // ==================== JAR MANAGEMENT ====================

    @PluginMethod
    public void list(PluginCall call) {
        worker.execute(() -> {
            try {
                JSArray arr = new JSArray();
                File[] all = jarsDir().listFiles();
                if (all != null) {
                    Arrays.sort(all, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
                    SharedPreferences bp = bioPrefs();
                    for (File f : all) {
                        if (!f.getName().endsWith(".db")) continue;
                        String name = f.getName().substring(0, f.getName().length() - 3);
                        File sdir = new File(new File(getContext().getFilesDir(), "snapshots"), name);
                        int snaps = 0;
                        if (sdir.exists() && sdir.isDirectory()) {
                            File[] sf = sdir.listFiles((d, n) -> n.endsWith(".db"));
                            snaps = sf == null ? 0 : sf.length;
                        }
                        JSObject item = new JSObject();
                        item.put("name", name);
                        item.put("size", f.length());
                        item.put("modified", f.lastModified());
                        item.put("hasBiometric", bp.contains("ct_" + name));
                        item.put("snapshotCount", snaps);
                        arr.put(item);
                    }
                }
                call.resolve(new JSObject().put("jars", arr));
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void open(PluginCall call) {
        worker.execute(() -> {
            try {
                shut();
                String name = call.getString("name");
                String pw = call.getString("password");
                boolean create = call.getBoolean("create", false);
                if (pw == null || pw.length() < 4) throw new Exception("Password needs 4 or more characters.");
                File f = jarFile(name);
                if (create && f.exists()) throw new Exception("A jar with that name is already on the shelf.");
                if (!create && !f.exists()) throw new Exception("Database jar not found.");
                if (!create) {
                    verifyEncryptedPassword(f, pw);
                }
                synchronized (this) {
                    db = openSqlCipher(f, pw);
                    openJarName = name;
                    openPassword = pw;
                }
                call.resolve(new JSObject().put("name", name));
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        worker.execute(() -> {
            shut();
            call.resolve();
        });
    }

    @PluginMethod
    public void renameJar(PluginCall call) {
        worker.execute(() -> {
            try {
                String oldName = call.getString("oldName");
                String newName = call.getString("newName");
                File src = jarFile(oldName);
                File dst = jarFile(newName);
                if (!src.exists()) throw new Exception("Source database not found.");
                if (dst.exists()) throw new Exception("Target name already exists on the shelf.");
                if (oldName.equals(openJarName)) shut();
                if (!src.renameTo(dst)) throw new Exception("Could not rename database file.");
                // Rename snapshots folder if present
                File snapRoot = new File(getContext().getFilesDir(), "snapshots");
                File oldSnap = new File(snapRoot, oldName);
                File newSnap = new File(snapRoot, newName);
                if (oldSnap.exists()) oldSnap.renameTo(newSnap);
                // Migrate biometric entry if present
                SharedPreferences bp = bioPrefs();
                if (bp.contains("ct_" + oldName)) {
                    bp.edit()
                        .putString("ct_" + newName, bp.getString("ct_" + oldName, null))
                        .putString("iv_" + newName, bp.getString("iv_" + oldName, null))
                        .remove("ct_" + oldName)
                        .remove("iv_" + oldName)
                        .apply();
                }
                call.resolve(new JSObject().put("name", newName));
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void rekey(PluginCall call) {
        worker.execute(() -> {
            try {
                String name = call.getString("name");
                String oldPw = call.getString("oldPassword");
                String newPw = call.getString("newPassword");
                if (newPw == null || newPw.length() < 4) throw new Exception("New password needs 4 or more characters.");
                File f = jarFile(name);
                if (!f.exists()) throw new Exception("Database jar not found.");
                boolean wasOpen = name.equals(openJarName);
                if (wasOpen) shut();
                verifyEncryptedPassword(f, oldPw);
                SQLiteDatabase tmp = openSqlCipher(f, oldPw);
                try {
                    tmp.rawExecSQL("PRAGMA rekey = " + sqlQuote(newPw));
                } finally {
                    tmp.close();
                }
                // Clear old biometric token since password changed
                bioPrefs().edit().remove("ct_" + name).remove("iv_" + name).apply();
                if (wasOpen) {
                    synchronized (this) {
                        db = openSqlCipher(f, newPw);
                        openJarName = name;
                        openPassword = newPw;
                    }
                }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        worker.execute(() -> {
            try {
                String name = call.getString("name");
                if (name != null && name.equals(openJarName)) shut();
                SQLiteDatabase.deleteDatabase(jarFile(name));
                deleteRecursive(new File(new File(getContext().getFilesDir(), "snapshots"), name));
                bioPrefs().edit().remove("ct_" + name).remove("iv_" + name).apply();
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    // ==================== QUERY EXECUTION & DRY RUN ====================

    @PluginMethod
    public void run(PluginCall call) {
        worker.execute(() -> {
            long startNs = System.nanoTime();
            try {
                SQLiteDatabase activeDb;
                synchronized (this) {
                    if (db == null) throw new Exception("No database is currently open.");
                    if (db.inTransaction()) throw new Exception("Keep or Undo the pending Dry Run first.");
                    activeDb = db;
                }
                JSArray statements = call.getArray("statements");
                if (statements == null || statements.length() == 0) {
                    throw new Exception("No SQL statements provided.");
                }
                boolean hold = call.getBoolean("hold", false);
                int rowLimit = Math.max(1, Math.min(5000, call.getInt("limit", 500)));
                boolean autoSnapshot = call.getBoolean("autoSnapshot", false);
                String snapLabel = call.getString("snapshotLabel", "Auto snapshot");

                if (autoSnapshot && openJarName != null) {
                    try {
                        saveSnapshotInternal(openJarName, snapLabel);
                    } catch (Exception e) {
                        throw new Exception("Snapshot failed, nothing was changed: " + e.getMessage());
                    }
                }

                JSArray results = new JSArray();
                long changed = 0;
                activeDb.beginTransaction();
                boolean keptOpen = false;
                try {
                    for (int s = 0; s < statements.length(); s++) {
                        String sql = statements.getString(s).trim();
                        if (sql.isEmpty()) continue;
                        boolean returnsRows = sql.matches("(?is)^(select|with|pragma|explain|values)\\b.*")
                            && !(sql.matches("(?is)^with\\b.*") && sql.matches("(?is).*\\b(insert|update|delete)\\b.*") && !sql.matches("(?is).*\\breturning\\b.*"));
                        if (!returnsRows && sql.matches("(?is).*\\breturning\\b.*")) {
                            returnsRows = true;
                        }
                        if (returnsRows) {
                            try (Cursor q = activeDb.rawQuery(sql, new String[0])) {
                                JSArray cols = new JSArray();
                                JSArray rows = new JSArray();
                                String[] colNames = q.getColumnNames();
                                for (String n : colNames) cols.put(n);
                                int total = 0;
                                while (q.moveToNext()) {
                                    if (total++ >= rowLimit) continue;
                                    JSArray row = new JSArray();
                                    for (int i = 0; i < q.getColumnCount(); i++) {
                                        int t = q.getType(i);
                                        if (t == Cursor.FIELD_TYPE_NULL) {
                                            row.put(JSObject.NULL);
                                        } else if (t == Cursor.FIELD_TYPE_BLOB) {
                                            byte[] blob = q.getBlob(i);
                                            row.put("[blob " + (blob == null ? 0 : blob.length) + "B]");
                                        } else if (t == Cursor.FIELD_TYPE_INTEGER) {
                                            long v = q.getLong(i);
                                            row.put(v >= -9007199254740991L && v <= 9007199254740991L ? (Object) v : (Object) String.valueOf(v));
                                        } else if (t == Cursor.FIELD_TYPE_FLOAT) {
                                            row.put(q.getDouble(i));
                                        } else {
                                            row.put(q.getString(i));
                                        }
                                    }
                                    rows.put(row);
                                }
                                JSObject resObj = new JSObject();
                                resObj.put("columns", cols);
                                resObj.put("rows", rows);
                                resObj.put("total", total);
                                resObj.put("truncated", total > rowLimit);
                                results.put(resObj);
                            }
                            if (sql.matches("(?is)^(insert|update|delete|replace|with)\\b.*")) {
                                try (Cursor cq = activeDb.rawQuery("SELECT changes()", new String[0])) {
                                    if (cq.moveToFirst()) changed += cq.getLong(0);
                                }
                            }
                        } else {
                            activeDb.execSQL(sql);
                            if (sql.matches("(?is)^(insert|update|delete|replace|with)\\b.*")) {
                                try (Cursor cq = activeDb.rawQuery("SELECT changes()", new String[0])) {
                                    if (cq.moveToFirst()) changed += cq.getLong(0);
                                }
                            }
                        }
                    }
                    keptOpen = hold;
                    if (!keptOpen) activeDb.setTransactionSuccessful();
                } finally {
                    if (!keptOpen) activeDb.endTransaction();
                }
                long elapsedMs = (System.nanoTime() - startNs) / 1_000_000L;
                JSObject out = new JSObject();
                out.put("results", results);
                out.put("changed", changed);
                out.put("elapsedMs", elapsedMs);
                call.resolve(out);
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void finish(PluginCall call) {
        worker.execute(() -> {
            try {
                boolean keep = call.getBoolean("keep", false);
                synchronized (this) {
                    if (db != null && db.inTransaction()) {
                        if (keep) db.setTransactionSuccessful();
                        db.endTransaction();
                    }
                }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    // ==================== TIME MACHINE (ENCRYPTED SNAPSHOTS) ====================

    private JSObject saveSnapshotInternal(String name, String label) throws Exception {
        File src = jarFile(name);
        if (!src.exists()) throw new Exception("Jar not found.");
        File sdir = snapshotsDir(name);
        long ts = System.currentTimeMillis();
        String id = "snap_" + ts;
        File dst = new File(sdir, id + ".db");
        copyFile(src, dst);

        File metaFile = new File(sdir, "index.json");
        JSONArray list = new JSONArray();
        if (metaFile.exists()) {
            try {
                list = new JSONArray(readUtf8File(metaFile));
            } catch (Exception ignored) {
                list = new JSONArray();
            }
        }
        JSONObject entry = new JSONObject();
        entry.put("id", id);
        entry.put("label", label == null || label.trim().isEmpty() ? "Snapshot" : label.trim());
        entry.put("timestamp", ts);
        entry.put("size", dst.length());

        JSONArray next = new JSONArray();
        next.put(entry);
        // Keep last 25 snapshots per jar
        for (int i = 0; i < list.length() && next.length() < 25; i++) {
            next.put(list.getJSONObject(i));
        }
        // Prune older snapshot files
        for (int i = 24; i < list.length(); i++) {
            String oldId = list.getJSONObject(i).optString("id");
            if (!oldId.isEmpty()) new File(sdir, oldId + ".db").delete();
        }
        writeUtf8File(metaFile, next.toString());

        JSObject ret = new JSObject();
        ret.put("id", id);
        ret.put("label", entry.getString("label"));
        ret.put("timestamp", ts);
        ret.put("size", dst.length());
        return ret;
    }

    @PluginMethod
    public void createSnapshot(PluginCall call) {
        worker.execute(() -> {
            try {
                String name = call.getString("name", openJarName);
                String label = call.getString("label", "Manual checkpoint");
                if (name == null) throw new Exception("No database selected.");
                JSObject snap = saveSnapshotInternal(name, label);
                call.resolve(snap);
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void listSnapshots(PluginCall call) {
        worker.execute(() -> {
            try {
                String name = call.getString("name", openJarName);
                if (name == null) throw new Exception("No database selected.");
                File sdir = snapshotsDir(name);
                File metaFile = new File(sdir, "index.json");
                JSArray arr = new JSArray();
                if (metaFile.exists()) {
                    JSONArray list = new JSONArray(readUtf8File(metaFile));
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject o = list.getJSONObject(i);
                        File f = new File(sdir, o.optString("id") + ".db");
                        if (!f.exists()) continue;
                        JSObject item = new JSObject();
                        item.put("id", o.optString("id"));
                        item.put("label", o.optString("label"));
                        item.put("timestamp", o.optLong("timestamp"));
                        item.put("size", f.length());
                        arr.put(item);
                    }
                }
                call.resolve(new JSObject().put("snapshots", arr));
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void restoreSnapshot(PluginCall call) {
        worker.execute(() -> {
            try {
                String name = call.getString("name", openJarName);
                String id = call.getString("id");
                if (name == null || id == null) throw new Exception("Snapshot ID required.");
                File sdir = snapshotsDir(name);
                File snapFile = new File(sdir, id + ".db");
                if (!snapFile.exists()) throw new Exception("Snapshot file not found.");
                String savedPw = openPassword;
                if (!name.equals(openJarName) || savedPw == null) throw new Exception("Open the database before restoring.");
                try {
                    verifyEncryptedPassword(snapFile, savedPw);
                } catch (Exception e) {
                    throw new Exception("This snapshot uses an older password. Nothing was changed.");
                }
                File target = jarFile(name);
                File staged = new File(getContext().getCacheDir(), "restore_staged.db");
                copyFile(snapFile, staged);
                shut();
                try {
                    saveSnapshotInternal(name, "Before restore");
                    copyFile(staged, target);
                } finally {
                    staged.delete();
                    synchronized (this) {
                        db = openSqlCipher(target, savedPw);
                        openJarName = name;
                        openPassword = savedPw;
                    }
                }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteSnapshot(PluginCall call) {
        worker.execute(() -> {
            try {
                String name = call.getString("name", openJarName);
                String id = call.getString("id");
                File sdir = snapshotsDir(name);
                new File(sdir, id + ".db").delete();
                File metaFile = new File(sdir, "index.json");
                if (metaFile.exists()) {
                    JSONArray list = new JSONArray(readUtf8File(metaFile));
                    JSONArray next = new JSONArray();
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject o = list.getJSONObject(i);
                        if (!id.equals(o.optString("id"))) next.put(o);
                    }
                    writeUtf8File(metaFile, next.toString());
                }
                call.resolve();
            } catch (Exception e) {
                call.reject(e.getMessage());
            }
        });
    }

    // ==================== BIOMETRIC / FINGERPRINT LOCK ====================

    private SecretKey getOrCreateBioKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return (SecretKey) ks.getKey(KEY_ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
            .build();
        kg.init(spec);
        return kg.generateKey();
    }

    private void initBio(Cipher cipher, int mode, byte[] iv) throws Exception {
        try {
            if (iv == null) cipher.init(mode, getOrCreateBioKey());
            else cipher.init(mode, getOrCreateBioKey(), new GCMParameterSpec(128, iv));
        } catch (android.security.keystore.KeyPermanentlyInvalidatedException e) {
            KeyStore ks = KeyStore.getInstance(ANDROID_KEYSTORE);
            ks.load(null);
            ks.deleteEntry(KEY_ALIAS);
            bioPrefs().edit().clear().apply();
            if (iv != null) throw new Exception("Your fingerprints changed. Use the password, then turn fingerprint on again.");
            cipher.init(mode, getOrCreateBioKey());
        }
    }

    @PluginMethod
    public void setSecure(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        getActivity().runOnUiThread(() -> {
            int flag = android.view.WindowManager.LayoutParams.FLAG_SECURE;
            if (on) getActivity().getWindow().addFlags(flag);
            else getActivity().getWindow().clearFlags(flag);
            call.resolve();
        });
    }

    @PluginMethod
    public void biometricStatus(PluginCall call) {
        int res = BiometricManager.from(getContext()).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        call.resolve(new JSObject().put("available", res == BiometricManager.BIOMETRIC_SUCCESS).put("code", res));
    }

    @PluginMethod
    public void biometricEnable(PluginCall call) {
        String name = call.getString("name", openJarName);
        String password = call.getString("password", openPassword);
        if (name == null || password == null || password.length() < 4) {
            call.reject("Open the jar or provide its password first.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                initBio(cipher, Cipher.ENCRYPT_MODE, null);
                BiometricPrompt prompt = new BiometricPrompt(
                    (FragmentActivity) getActivity(),
                    ContextCompat.getMainExecutor(getContext()),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            try {
                                Cipher c = result.getCryptoObject().getCipher();
                                byte[] ct = c.doFinal(password.getBytes(StandardCharsets.UTF_8));
                                byte[] iv = c.getIV();
                                bioPrefs().edit()
                                    .putString("ct_" + name, Base64.encodeToString(ct, Base64.NO_WRAP))
                                    .putString("iv_" + name, Base64.encodeToString(iv, Base64.NO_WRAP))
                                    .apply();
                                call.resolve(new JSObject().put("enabled", true));
                            } catch (Exception e) {
                                call.reject("Biometric encryption failed: " + e.getMessage());
                            }
                        }
                        @Override
                        public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                            call.reject(msg.toString());
                        }
                    }
                );
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Enable fingerprint for " + name)
                    .setSubtitle("Encrypts this jar's key in Android Keystore")
                    .setNegativeButtonText("Cancel")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .build();
                prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
            } catch (Exception e) {
                call.reject("Biometric setup unavailable: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void biometricDisable(PluginCall call) {
        String name = call.getString("name", openJarName);
        if (name != null) {
            bioPrefs().edit().remove("ct_" + name).remove("iv_" + name).apply();
        }
        call.resolve();
    }

    @PluginMethod
    public void biometricUnlock(PluginCall call) {
        String name = call.getString("name");
        if (name == null) {
            call.reject("Jar name required.");
            return;
        }
        String ctB64 = bioPrefs().getString("ct_" + name, null);
        String ivB64 = bioPrefs().getString("iv_" + name, null);
        if (ctB64 == null || ivB64 == null) {
            call.reject("Fingerprint unlock is not enabled for this jar.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                byte[] iv = Base64.decode(ivB64, Base64.NO_WRAP);
                byte[] ct = Base64.decode(ctB64, Base64.NO_WRAP);
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                initBio(cipher, Cipher.DECRYPT_MODE, iv);
                BiometricPrompt prompt = new BiometricPrompt(
                    (FragmentActivity) getActivity(),
                    ContextCompat.getMainExecutor(getContext()),
                    new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                            worker.execute(() -> {
                                try {
                                    Cipher c = result.getCryptoObject().getCipher();
                                    String pw = new String(c.doFinal(ct), StandardCharsets.UTF_8);
                                    shut();
                                    File f = jarFile(name);
                                    verifyEncryptedPassword(f, pw);
                                    synchronized (Pestle.this) {
                                        db = openSqlCipher(f, pw);
                                        openJarName = name;
                                        openPassword = pw;
                                    }
                                    call.resolve(new JSObject().put("name", name));
                                } catch (Exception e) {
                                    call.reject("Unlock failed: " + e.getMessage());
                                }
                            });
                        }
                        @Override
                        public void onAuthenticationError(int code, @NonNull CharSequence msg) {
                            call.reject(msg.toString());
                        }
                    }
                );
                BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("Unlock " + name)
                    .setSubtitle("Use your fingerprint to open this encrypted jar")
                    .setNegativeButtonText("Use password")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .build();
                prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
            } catch (Exception e) {
                call.reject("Biometric unlock failed: " + e.getMessage());
            }
        });
    }

    // ==================== IMPORT / EXPORT JARS & FILES ====================

    @PluginMethod
    public void importJar(PluginCall call) {
        startActivityForResult(
            call,
            new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),
            "onImportJarResult"
        );
    }

    @ActivityCallback
    private void onImportJarResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("No file chosen.");
            return;
        }
        Uri srcUri = result.getData().getData();
        String name = call.getString("name");
        String mode = call.getString("mode", "encrypted"); // "encrypted" or "plaintext"
        String password = call.getString("password");

        worker.execute(() -> {
            File tmpPlain = null;
            boolean created = false;
            try {
                File target = jarFile(name);
                if (target.exists()) throw new Exception("A jar with that name is already on the shelf.");
                created = true;
                if ("plaintext".equals(mode)) {
                    if (password == null || password.length() < 4) {
                        throw new Exception("Set a password (4+ chars) to encrypt the imported SQLite database.");
                    }
                    tmpPlain = new File(getContext().getCacheDir(), "plain_in_" + System.currentTimeMillis() + ".db");
                    copyStream(getContext().getContentResolver().openInputStream(srcUri), new FileOutputStream(tmpPlain));
                    // Open plaintext SQLite via SQLCipher with empty key, then sqlcipher_export to encrypted target
                    SQLiteDatabase plainDb = openSqlCipher(tmpPlain, "");
                    try {
                        try (Cursor q = plainDb.rawQuery("SELECT count(*) FROM sqlite_master", new String[0])) {
                            q.moveToFirst();
                        }
                        plainDb.rawExecSQL("ATTACH DATABASE " + sqlQuote(target.getAbsolutePath()) + " AS encrypted KEY " + sqlQuote(password));
                        execSqlCipherExport(plainDb, "SELECT sqlcipher_export('encrypted')");
                        plainDb.rawExecSQL("DETACH DATABASE encrypted");
                    } finally {
                        plainDb.close();
                    }
                } else {
                    copyStream(getContext().getContentResolver().openInputStream(srcUri), new FileOutputStream(target));
                }
                call.resolve(new JSObject().put("name", name).put("mode", mode));
            } catch (Exception e) {
                try {
                    if (created) jarFile(name).delete();
                } catch (Exception ignored) {
                }
                call.reject("Import failed: " + e.getMessage());
            } finally {
                if (tmpPlain != null) tmpPlain.delete();
            }
        });
    }

    @PluginMethod
    public void exportJar(PluginCall call) {
        worker.execute(() -> {
            File tmpPlain = null;
            try {
                String savedTree = prefs().getString("tree", null);
                if (savedTree == null) throw new Exception("Choose a workspace/backup folder in Files or Settings first.");
                String name = call.getString("name", openJarName);
                String mode = call.getString("mode", "encrypted"); // "encrypted" or "decrypted"
                String pw = call.getString("password", openPassword);
                if (name == null) throw new Exception("No database selected.");

                File src = jarFile(name);
                if (!src.exists()) throw new Exception("Database jar not found.");

                Uri tree = Uri.parse(savedTree);
                Uri dirUri = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
                String suffix = "decrypted".equals(mode) ? "-decrypted-" : "-encrypted-";
                String outName = name + suffix + System.currentTimeMillis() + ".db";

                File fileToStream;
                if ("decrypted".equals(mode)) {
                    if (pw == null || pw.isEmpty()) throw new Exception("Password required to export a decrypted .db copy.");
                    tmpPlain = new File(getContext().getCacheDir(), "plain_out_" + System.currentTimeMillis() + ".db");
                    SQLiteDatabase encDb = openSqlCipher(src, pw);
                    try {
                        encDb.rawExecSQL("ATTACH DATABASE " + sqlQuote(tmpPlain.getAbsolutePath()) + " AS plaintext KEY ''");
                        execSqlCipherExport(encDb, "SELECT sqlcipher_export('plaintext')");
                        encDb.rawExecSQL("DETACH DATABASE plaintext");
                    } finally {
                        encDb.close();
                    }
                    fileToStream = tmpPlain;
                } else {
                    fileToStream = src;
                }

                Uri doc = DocumentsContract.createDocument(
                    getContext().getContentResolver(),
                    dirUri,
                    "application/octet-stream",
                    outName
                );
                if (doc == null) throw new Exception("Could not create file in workspace folder.");
                copyStream(new FileInputStream(fileToStream), getContext().getContentResolver().openOutputStream(doc));
                call.resolve(new JSObject().put("fileName", outName).put("mode", mode));
            } catch (Exception e) {
                call.reject("Export failed: " + e.getMessage());
            } finally {
                if (tmpPlain != null) tmpPlain.delete();
            }
        });
    }

    @PluginMethod
    public void backup(PluginCall call) {
        call.getData().put("mode", "encrypted");
        exportJar(call);
    }

    @PluginMethod
    public void pickFileText(PluginCall call) {
        startActivityForResult(
            call,
            new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"),
            "onPickFileTextResult"
        );
    }

    @ActivityCallback
    private void onPickFileTextResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("No file chosen.");
            return;
        }
        Uri uri = result.getData().getData();
        worker.execute(() -> {
            try {
                String displayName = queryDisplayName(uri);
                String text = readStreamUtf8(getContext().getContentResolver().openInputStream(uri));
                call.resolve(new JSObject().put("name", displayName).put("content", text).put("uri", uri.toString()));
            } catch (Exception e) {
                call.reject("Could not read file: " + e.getMessage());
            }
        });
    }

    // ==================== WORKSPACE FOLDER & FILES ====================

    @PluginMethod
    public void pickFolder(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            call.reject("No folder chosen.");
            return;
        }
        Uri tree = result.getData().getData();
        getContext().getContentResolver().takePersistableUriPermission(
            tree,
            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        );
        String treeId = DocumentsContract.getTreeDocumentId(tree);
        prefs().edit().putString("tree", tree.toString()).putString("treeName", treeId).apply();
        call.resolve(new JSObject().put("configured", true).put("uri", tree.toString()).put("name", treeId).put("rootDocId", treeId));
    }

    @PluginMethod
    public void getFolder(PluginCall call) {
        String uri = prefs().getString("tree", null);
        String name = prefs().getString("treeName", null);
        JSObject out = new JSObject();
        out.put("configured", uri != null);
        out.put("uri", uri == null ? "" : uri);
        out.put("name", name == null ? "" : name);
        out.put("rootDocId", uri == null ? "" : DocumentsContract.getTreeDocumentId(Uri.parse(uri)));
        call.resolve(out);
    }

    @PluginMethod
    public void listDir(PluginCall call) {
        worker.execute(() -> {
            try {
                String saved = prefs().getString("tree", null);
                if (saved == null) throw new Exception("No workspace folder configured.");
                Uri tree = Uri.parse(saved);
                String docId = call.getString("docId");
                if (docId == null || docId.isEmpty()) docId = DocumentsContract.getTreeDocumentId(tree);

                Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, docId);
                String[] proj = new String[] {
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                    DocumentsContract.Document.COLUMN_SIZE,
                    DocumentsContract.Document.COLUMN_LAST_MODIFIED
                };
                List<JSObject> dirs = new ArrayList<>();
                List<JSObject> files = new ArrayList<>();
                try (Cursor c = getContext().getContentResolver().query(childrenUri, proj, null, null, null)) {
                    if (c != null) {
                        while (c.moveToNext()) {
                            String id = c.getString(0);
                            String name = c.getString(1);
                            String mime = c.getString(2);
                            long size = c.isNull(3) ? 0 : c.getLong(3);
                            long mod = c.isNull(4) ? 0 : c.getLong(4);
                            boolean isDir = DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
                            JSObject o = new JSObject();
                            o.put("docId", id);
                            o.put("name", name);
                            o.put("mime", mime == null ? "" : mime);
                            o.put("size", size);
                            o.put("modified", mod);
                            o.put("isDir", isDir);
                            if (isDir) dirs.add(o);
                            else files.add(o);
                        }
                    }
                }
                Collections.sort(dirs, (a, b) -> a.getString("name", "").compareToIgnoreCase(b.getString("name", "")));
                Collections.sort(files, (a, b) -> a.getString("name", "").compareToIgnoreCase(b.getString("name", "")));
                JSArray all = new JSArray();
                for (JSObject d : dirs) all.put(d);
                for (JSObject f : files) all.put(f);
                call.resolve(new JSObject().put("docId", docId).put("items", all));
            } catch (Exception e) {
                call.reject("Could not list folder: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void readFile(PluginCall call) {
        worker.execute(() -> {
            try {
                String saved = prefs().getString("tree", null);
                if (saved == null) throw new Exception("No workspace folder configured.");
                String docId = call.getString("docId");
                Uri uri = DocumentsContract.buildDocumentUriUsingTree(Uri.parse(saved), docId);
                String text = readStreamUtf8(getContext().getContentResolver().openInputStream(uri));
                call.resolve(new JSObject().put("docId", docId).put("content", text));
            } catch (Exception e) {
                call.reject("Could not read file: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void writeFile(PluginCall call) {
        worker.execute(() -> {
            try {
                String saved = prefs().getString("tree", null);
                if (saved == null) throw new Exception("Choose a workspace folder first.");
                Uri tree = Uri.parse(saved);
                String docId = call.getString("docId");
                String parentDocId = call.getString("parentDocId");
                String name = call.getString("name");
                String mime = call.getString("mime", "text/plain");
                String content = call.getString("content", "");

                ContentResolver cr = getContext().getContentResolver();
                Uri targetUri;
                if (docId != null && !docId.isEmpty()) {
                    targetUri = DocumentsContract.buildDocumentUriUsingTree(tree, docId);
                } else {
                    if (parentDocId == null || parentDocId.isEmpty()) parentDocId = DocumentsContract.getTreeDocumentId(tree);
                    Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(tree, parentDocId);
                    targetUri = DocumentsContract.createDocument(cr, parentUri, mime, name);
                    if (targetUri == null) throw new Exception("Could not create file " + name);
                    docId = DocumentsContract.getDocumentId(targetUri);
                }
                try (OutputStream os = cr.openOutputStream(targetUri, "wt")) {
                    if (os == null) throw new Exception("Could not open file for writing.");
                    os.write(content.getBytes(StandardCharsets.UTF_8));
                    os.flush();
                }
                call.resolve(new JSObject().put("docId", docId).put("name", name));
            } catch (Exception e) {
                call.reject("Could not write file: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void createDir(PluginCall call) {
        worker.execute(() -> {
            try {
                String saved = prefs().getString("tree", null);
                if (saved == null) throw new Exception("Choose a workspace folder first.");
                Uri tree = Uri.parse(saved);
                String parentDocId = call.getString("parentDocId");
                if (parentDocId == null || parentDocId.isEmpty()) parentDocId = DocumentsContract.getTreeDocumentId(tree);
                String name = call.getString("name");
                Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(tree, parentDocId);
                Uri created = DocumentsContract.createDocument(
                    getContext().getContentResolver(),
                    parentUri,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    name
                );
                if (created == null) throw new Exception("Could not create folder.");
                call.resolve(new JSObject().put("docId", DocumentsContract.getDocumentId(created)).put("name", name));
            } catch (Exception e) {
                call.reject("Could not create folder: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void renameDoc(PluginCall call) {
        worker.execute(() -> {
            try {
                String saved = prefs().getString("tree", null);
                if (saved == null) throw new Exception("No workspace folder configured.");
                Uri uri = DocumentsContract.buildDocumentUriUsingTree(Uri.parse(saved), call.getString("docId"));
                Uri renamed = DocumentsContract.renameDocument(getContext().getContentResolver(), uri, call.getString("newName"));
                call.resolve(new JSObject().put("docId", renamed != null ? DocumentsContract.getDocumentId(renamed) : ""));
            } catch (Exception e) {
                call.reject("Could not rename item: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void deleteDoc(PluginCall call) {
        worker.execute(() -> {
            try {
                String saved = prefs().getString("tree", null);
                if (saved == null) throw new Exception("No workspace folder configured.");
                Uri uri = DocumentsContract.buildDocumentUriUsingTree(Uri.parse(saved), call.getString("docId"));
                DocumentsContract.deleteDocument(getContext().getContentResolver(), uri);
                call.resolve();
            } catch (Exception e) {
                call.reject("Could not delete item: " + e.getMessage());
            }
        });
    }

    // ==================== HELPERS ====================

    private String queryDisplayName(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception ignored) {
        }
        return "imported_file";
    }

    private String readStreamUtf8(InputStream in) throws IOException {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            char[] buf = new char[8192];
            int n;
            while ((n = br.read(buf)) > 0) sb.append(buf, 0, n);
        }
        return sb.toString();
    }

    private String readUtf8File(File f) throws IOException {
        return readStreamUtf8(new FileInputStream(f));
    }

    private void writeUtf8File(File f, String content) throws IOException {
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        }
    }
}
