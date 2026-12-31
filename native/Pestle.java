package io.github.tharunstryker.pestle;

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.*;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import net.zetetic.database.sqlcipher.SQLiteDatabase;

@CapacitorPlugin(name = "Pestle")
public class Pestle extends Plugin {
    static { System.loadLibrary("sqlcipher"); }
    private SQLiteDatabase db;

    private File jar(String name) {
        if (name == null || !name.matches("[A-Za-z0-9_-]{1,40}")) throw new IllegalArgumentException("Use letters, numbers, - or _ for names.");
        File dir = new File(getContext().getFilesDir(), "jars");
        dir.mkdirs();
        return new File(dir, name + ".db");
    }
    private SQLiteDatabase openFile(File f, String pw) { return SQLiteDatabase.openOrCreateDatabase(f, pw, null, null, null); }
    private void copy(InputStream in, OutputStream out) throws IOException {
        try (InputStream i = in; OutputStream o = out) {
            byte[] b = new byte[8192];
            for (int n; (n = i.read(b)) > 0; ) o.write(b, 0, n);
        }
    }
    private void shut() {
        if (db == null) return;
        while (db.inTransaction()) db.endTransaction();
        db.close(); db = null;
    }

    @PluginMethod public void list(PluginCall c) {
        JSArray a = new JSArray();
        File[] all = new File(getContext().getFilesDir(), "jars").listFiles();
        if (all != null) for (File f : all)
            if (f.getName().endsWith(".db")) a.put(new JSObject().put("name", f.getName().replace(".db", "")).put("size", f.length()));
        c.resolve(new JSObject().put("jars", a));
    }

    @PluginMethod public void open(PluginCall c) {
        try {
            shut();
            File f = jar(c.getString("name"));
            String pw = c.getString("password");
            boolean create = c.getBoolean("create", false);
            if (pw == null || pw.length() < 4) throw new Exception("Password needs 4 or more characters.");
            if (create == f.exists()) throw new Exception(create ? "That name is already on the shelf." : "Database not found.");
            if (!create) {
                // test the password on a copy so a failed attempt cannot damage the real file
                File probe = new File(getContext().getCacheDir(), "probe.db");
                try {
                    copy(new FileInputStream(f), new FileOutputStream(probe));
                    SQLiteDatabase p = openFile(probe, pw);
                    try (Cursor q = p.rawQuery("SELECT count(*) FROM sqlite_master", new String[0])) { q.moveToFirst(); }
                    finally { p.close(); }
                } catch (Exception e) { throw new Exception("Wrong password, or not an encrypted database."); }
                finally { probe.delete(); }
            }
            db = openFile(f, pw);
            c.resolve();
        } catch (Exception e) { c.reject(e.getMessage()); }
    }

    @PluginMethod public void close(PluginCall c) { shut(); c.resolve(); }

    // hold=true keeps the transaction open so the user can Keep or Undo
    @PluginMethod public void run(PluginCall c) {
        try {
            if (db == null) throw new Exception("No database open.");
            if (db.inTransaction()) throw new Exception("Keep or Undo the last change first.");
            JSArray statements = c.getArray("statements");
            JSArray results = new JSArray();
            long changed = 0;
            db.beginTransaction();
            boolean held = false;
            try {
                for (int s = 0; s < statements.length(); s++) {
                    String sql = statements.getString(s);
                    if (sql.matches("(?is)^(select|with|pragma|explain|values)\\b.*") && !(sql.matches("(?is)^with\\b.*") && sql.matches("(?is).*\\b(insert|update|delete)\\b.*"))) {
                        try (Cursor q = db.rawQuery(sql, new String[0])) {
                            JSArray cols = new JSArray(), rows = new JSArray();
                            for (String n : q.getColumnNames()) cols.put(n);
                            int total = 0;
                            while (q.moveToNext()) {
                                if (total++ >= 500) continue;
                                JSArray row = new JSArray();
                                for (int i = 0; i < q.getColumnCount(); i++) {
                                    int t = q.getType(i);
                                    row.put(t == Cursor.FIELD_TYPE_NULL ? JSObject.NULL : t == Cursor.FIELD_TYPE_BLOB ? "[blob]" : q.getString(i));
                                }
                                rows.put(row);
                            }
                            results.put(new JSObject().put("columns", cols).put("rows", rows).put("total", total));
                        }
                    } else {
                        db.execSQL(sql);
                        if (sql.matches("(?is)^(insert|update|delete|replace|with)\\b.*"))
                            try (Cursor q = db.rawQuery("SELECT changes()", new String[0])) { q.moveToFirst(); changed += q.getLong(0); }
                    }
                }
                held = c.getBoolean("hold", false);
                if (!held) db.setTransactionSuccessful();
            } finally { if (!held) db.endTransaction(); }
            c.resolve(new JSObject().put("results", results).put("changed", changed));
        } catch (Exception e) { c.reject(e.getMessage()); }
    }

    @PluginMethod public void finish(PluginCall c) {
        try {
            if (db != null && db.inTransaction()) {
                if (c.getBoolean("keep", false)) db.setTransactionSuccessful();
                db.endTransaction();
            }
            c.resolve();
        } catch (Exception e) { c.reject(e.getMessage()); }
    }

    @PluginMethod public void remove(PluginCall c) {
        try { shut(); SQLiteDatabase.deleteDatabase(jar(c.getString("name"))); c.resolve(); }
        catch (Exception e) { c.reject(e.getMessage()); }
    }

    @PluginMethod public void pickFolder(PluginCall c) { startActivityForResult(c, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "folder"); }
    @ActivityCallback private void folder(PluginCall c, ActivityResult r) {
        if (c == null) return;
        if (r.getResultCode() != Activity.RESULT_OK || r.getData() == null) { c.reject("No folder chosen."); return; }
        Uri tree = r.getData().getData();
        getContext().getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        getContext().getSharedPreferences("p", 0).edit().putString("tree", tree.toString()).apply();
        c.resolve();
    }

    @PluginMethod public void backup(PluginCall c) {
        try {
            String saved = getContext().getSharedPreferences("p", 0).getString("tree", null);
            if (saved == null) throw new Exception("Choose a backup folder in Settings first.");
            shut();
            String name = c.getString("name");
            Uri tree = Uri.parse(saved);
            Uri dir = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            Uri doc = DocumentsContract.createDocument(getContext().getContentResolver(), dir, "application/octet-stream", name + "-" + System.currentTimeMillis() + ".db");
            copy(new FileInputStream(jar(name)), getContext().getContentResolver().openOutputStream(doc));
            c.resolve();
        } catch (Exception e) { c.reject(e.getMessage()); }
    }

    @PluginMethod public void importJar(PluginCall c) {
        startActivityForResult(c, new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), "imported");
    }
    @ActivityCallback private void imported(PluginCall c, ActivityResult r) {
        if (c == null) return;
        try {
            if (r.getResultCode() != Activity.RESULT_OK || r.getData() == null) throw new Exception("No file chosen.");
            File f = jar(c.getString("name"));
            if (f.exists()) throw new Exception("That name is already on the shelf.");
            copy(getContext().getContentResolver().openInputStream(r.getData().getData()), new FileOutputStream(f));
            c.resolve();
        } catch (Exception e) { c.reject(e.getMessage()); }
    }
}
