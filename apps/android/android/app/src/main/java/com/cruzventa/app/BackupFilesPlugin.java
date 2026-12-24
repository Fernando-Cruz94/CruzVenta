package com.cruzventa.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;

/** Moves copies of the data between the app and a place the person chooses. It only touches CruzVenta's own files. */
@CapacitorPlugin(name = "BackupFiles")
public class BackupFilesPlugin extends Plugin {

    private static final String SUFFIX = "SQLite.db";
    private static final String DATABASE = "cruzventa";
    private static final String[] SIDE_FILES = { "-wal", "-shm", "-journal" };

    private interface Work {
        void run() throws Exception;
    }

    private File folder() {
        return getContext().getDatabasePath(DATABASE + SUFFIX).getParentFile();
    }

    /** A file of a copy. The data in use can never be named here. */
    private File copy(PluginCall call, String key) throws IOException {
        String name = call.getString(key, "");
        if (name == null || !name.matches("cruzventa-[\\w-]+")) throw new IOException("Unknown copy");
        return new File(folder(), name + SUFFIX);
    }

    private void inBackground(PluginCall call, Work work) {
        getBridge().execute(() -> {
            try {
                work.run();
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), error);
            }
        });
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray files = new JSArray();
        File[] found = folder().listFiles((dir, name) -> name.startsWith(DATABASE + "-") && name.endsWith(SUFFIX));
        if (found != null) for (File file : found) files.put(new JSObject().put("name", file.getName()).put("size", file.length()));
        call.resolve(new JSObject().put("folder", folder().getPath()).put("files", files));
    }

    @PluginMethod
    public void remove(PluginCall call) {
        inBackground(call, () -> {
            File file = copy(call, "name");
            for (String side : SIDE_FILES) new File(file.getPath() + side).delete();
            if (file.exists() && !file.delete()) throw new IOException("The file could not be removed");
            call.resolve();
        });
    }

    @PluginMethod
    public void save(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, call.getString("title"));
        startActivityForResult(call, intent, "saveResult");
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        Uri target = chosen(call, result);
        if (target == null) return;
        inBackground(call, () -> {
            ContentResolver resolver = getContext().getContentResolver();
            try {
                File source = copy(call, "name");
                byte[] sent;
                try (InputStream in = new FileInputStream(source); OutputStream out = resolver.openOutputStream(target, "wt")) {
                    sent = transfer(in, out);
                    if (out instanceof FileOutputStream) ((FileOutputStream) out).getFD().sync();
                }
                // Read back from where it was saved: a copy that was never read does not count.
                try (InputStream in = resolver.openInputStream(target)) {
                    if (!Arrays.equals(sent, transfer(in, null))) throw new IOException("The copy does not match");
                }
            } catch (Exception error) {
                try {
                    DocumentsContract.deleteDocument(resolver, target);
                } catch (Exception ignored) {
                    // Some places do not allow deleting.
                }
                throw error;
            }
            call.resolve(new JSObject().put("done", true));
        });
    }

    @PluginMethod
    public void pick(PluginCall call) {
        startActivityForResult(call, new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), "pickResult");
    }

    @ActivityCallback
    private void pickResult(PluginCall call, ActivityResult result) {
        Uri source = chosen(call, result);
        if (source == null) return;
        inBackground(call, () -> {
            try (InputStream in = getContext().getContentResolver().openInputStream(source)) {
                write(in, copy(call, "name"));
            }
            call.resolve(new JSObject().put("done", true));
        });
    }

    /** Gives a finished copy its real name. */
    @PluginMethod
    public void rename(PluginCall call) {
        inBackground(call, () -> {
            File from = copy(call, "from");
            sync(from);
            if (!from.renameTo(copy(call, "name"))) throw new IOException("The copy could not be named");
            call.resolve();
        });
    }

    /** Copies one of the copies, so the original stays as it is. */
    @PluginMethod
    public void duplicate(PluginCall call) {
        inBackground(call, () -> {
            try (InputStream in = new FileInputStream(copy(call, "from"))) {
                write(in, copy(call, "name"));
            }
            call.resolve();
        });
    }

    /**
     * Swaps the data for a prepared copy. The database must be closed.
     * The last step is a single rename: a power cut leaves the old data or the new, never a mix.
     */
    @PluginMethod
    public void replace(PluginCall call) {
        inBackground(call, () -> {
            File prepared = copy(call, "from");
            File kept = copy(call, "keepAs");
            File current = new File(folder(), DATABASE + SUFFIX);
            if (!prepared.exists() || pending(prepared)) throw new FileNotFoundException("There is no copy ready");
            // After a clean close nothing is pending. Otherwise the main file may not have the last sales yet.
            if (Boolean.TRUE.equals(call.getBoolean("healthy")) && pending(current)) throw new IOException("The database is still in use");
            if (current.exists()) {
                try (InputStream in = new FileInputStream(current)) {
                    write(in, kept);
                }
            }
            for (String side : SIDE_FILES) new File(current.getPath() + side).delete();
            sync(prepared);
            if (!prepared.renameTo(current)) throw new IOException("The copy could not be put in place");
            call.resolve();
        });
    }

    private boolean pending(File database) {
        return new File(database.getPath() + "-wal").length() > 0 || new File(database.getPath() + "-journal").length() > 0;
    }

    /** Null when the person went back without choosing. */
    private Uri chosen(PluginCall call, ActivityResult result) {
        if (call == null) return null;
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (uri == null) call.resolve(new JSObject().put("done", false));
        return uri;
    }

    private void write(InputStream in, File target) throws IOException, NoSuchAlgorithmException {
        if (in == null) throw new FileNotFoundException("The file could not be opened");
        try (FileOutputStream out = new FileOutputStream(target)) {
            transfer(in, out);
            out.getFD().sync();
        }
    }

    private void sync(File file) throws IOException {
        try (FileOutputStream out = new FileOutputStream(file, true)) {
            out.getFD().sync();
        }
    }

    /** Copies everything and returns its fingerprint. */
    private byte[] transfer(InputStream in, OutputStream out) throws IOException, NoSuchAlgorithmException {
        if (in == null) throw new FileNotFoundException("The file could not be opened");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[1 << 16];
        for (int read; (read = in.read(buffer)) != -1;) {
            digest.update(buffer, 0, read);
            if (out != null) out.write(buffer, 0, read);
        }
        if (out != null) out.flush();
        return digest.digest();
    }
}
