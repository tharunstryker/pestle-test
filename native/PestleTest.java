package io.github.tharunstryker.pestletest;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.*;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import net.zetetic.database.sqlcipher.SQLiteDatabase;

@CapacitorPlugin(name = "PestleTest")
public class PestleTest extends Plugin {
    static { System.loadLibrary("sqlcipher"); }

    private File file(String name) { return new File(getContext().getFilesDir(), name); }

    private SQLiteDatabase open(File f, String password) {
        return SQLiteDatabase.openOrCreateDatabase(f, password, null, null, null);
    }

    private int count(File f, String password) {
        SQLiteDatabase db = open(f, password);
        try (android.database.Cursor c = db.rawQuery("SELECT COUNT(*) FROM t", new String[0])) {
            c.moveToFirst();
            return c.getInt(0);
        } finally { db.close(); }
    }

    private void copy(InputStream in, OutputStream out) throws IOException {
        try (InputStream i = in; OutputStream o = out) {
            byte[] buf = new byte[8192];
            for (int n; (n = i.read(buf)) > 0; ) o.write(buf, 0, n);
        }
    }

    private void done(PluginCall call, String text) {
        call.resolve(new JSObject().put("result", text));
    }

    @PluginMethod
    public void encrypt(PluginCall call) {
        try {
            String pw = call.getString("password");
            File f = file("test.db");
            f.delete(); // only this test app's own private file
            SQLiteDatabase db = open(f, pw);
            db.execSQL("CREATE TABLE t(x TEXT)");
            db.execSQL("INSERT INTO t VALUES ('secret')");
            db.close();

            byte[] head = new byte[15];
            try (DataInputStream in = new DataInputStream(new FileInputStream(f))) { in.readFully(head); }
            boolean hidden = !new String(head, "US-ASCII").equals("SQLite format 3");

            // try the wrong password on a copy, in case a failed open damages the file
            File wrong = file("wrong.db");
            copy(new FileInputStream(f), new FileOutputStream(wrong));
            boolean rejected = false;
            try { count(wrong, pw + "x"); } catch (Exception e) { rejected = true; }
            wrong.delete();

            boolean reads = count(f, pw) == 1;
            done(call, "File encrypted: " + pass(hidden) + "\nWrong password rejected: " + pass(rejected)
                    + "\nRight password reads: " + pass(reads));
        } catch (Exception e) { call.reject(e.toString()); }
    }

    private String pass(boolean ok) { return ok ? "PASS" : "FAIL"; }

    @PluginMethod
    public void pickFolder(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult r) {
        if (call == null) return;
        if (r.getResultCode() != Activity.RESULT_OK || r.getData() == null) { call.reject("No folder chosen"); return; }
        Uri tree = r.getData().getData();
        getContext().getContentResolver().takePersistableUriPermission(tree,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        prefs().edit().putString("tree", tree.toString()).apply();
        done(call, "Folder saved: PASS");
    }

    private android.content.SharedPreferences prefs() {
        return getContext().getSharedPreferences("test", 0);
    }

    @PluginMethod
    public void roundTrip(PluginCall call) {
        try {
            String saved = prefs().getString("tree", null);
            if (saved == null || !file("test.db").exists()) { call.reject("Do steps 1 and 2 first"); return; }
            Uri tree = Uri.parse(saved);
            Uri dir = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
            Uri doc = DocumentsContract.createDocument(getContext().getContentResolver(), dir,
                    "application/octet-stream", "pestle-test-" + System.currentTimeMillis() + ".db");
            copy(new FileInputStream(file("test.db")), getContext().getContentResolver().openOutputStream(doc));
            prefs().edit().putString("doc", doc.toString()).apply();
            done(call, "Export and import: " + pass(importAndCount(doc, call.getString("password")) == 1));
        } catch (Exception e) { call.reject(e.toString()); }
    }

    private int importAndCount(Uri doc, String pw) throws IOException {
        File back = file("imported.db");
        copy(getContext().getContentResolver().openInputStream(doc), new FileOutputStream(back));
        return count(back, pw);
    }

    @PluginMethod
    public void reopen(PluginCall call) {
        try {
            String doc = prefs().getString("doc", null);
            if (doc == null) { call.reject("Do step 3 first"); return; }
            done(call, "Folder access after restart: " + pass(importAndCount(Uri.parse(doc), call.getString("password")) == 1));
        } catch (Exception e) { call.reject(e.toString()); }
    }
}
