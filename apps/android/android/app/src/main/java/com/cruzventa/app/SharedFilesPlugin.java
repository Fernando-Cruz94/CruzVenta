package com.cruzventa.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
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

/** Sends or keeps a ticket or a table when the person asks for it. It only reaches files of its own folder. */
@CapacitorPlugin(name = "SharedFiles")
public class SharedFilesPlugin extends Plugin {

    private static final long A_DAY = 24L * 60 * 60 * 1000;

    private File file(PluginCall call) throws IOException {
        String name = call.getString("name", "");
        if (name == null || !name.matches("[\\p{L}\\p{N} _-]{1,120}\\.(pdf|png|xlsx)")) throw new IOException("Unknown file");
        File folder = new File(getContext().getCacheDir(), "tickets");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("There is no place for the file");
        return new File(folder, name);
    }

    @PluginMethod
    public void put(PluginCall call) {
        getBridge().execute(() -> {
            try {
                File file = file(call);
                // The app that received an older one has had time to read it.
                File[] old = file.getParentFile().listFiles((one) -> System.currentTimeMillis() - one.lastModified() > A_DAY);
                if (old != null) for (File one : old) one.delete();
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
                }
                call.resolve();
            } catch (Exception error) {
                call.reject(String.valueOf(error.getMessage()), error);
            }
        });
    }

    @PluginMethod
    public void share(PluginCall call) {
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file(call));
            Intent intent = new Intent(Intent.ACTION_SEND).setType(call.getString("type")).putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.setClipData(ClipData.newRawUri(null, uri));
            getActivity().startActivity(Intent.createChooser(intent, null));
            call.resolve();
        } catch (Exception error) {
            call.reject(String.valueOf(error.getMessage()), error);
        }
    }

    @PluginMethod
    public void save(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type")).putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        startActivityForResult(call, intent, "saveResult");
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri target = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (target == null) {
            call.resolve(new JSObject().put("done", false));
            return;
        }
        getBridge().execute(() -> {
            ContentResolver resolver = getContext().getContentResolver();
            try (InputStream in = new FileInputStream(file(call)); OutputStream out = resolver.openOutputStream(target, "wt")) {
                if (out == null) throw new FileNotFoundException("The file could not be opened");
                byte[] buffer = new byte[1 << 16];
                for (int read; (read = in.read(buffer)) != -1;) out.write(buffer, 0, read);
                out.flush();
            } catch (Exception error) {
                try {
                    DocumentsContract.deleteDocument(resolver, target);
                } catch (Exception ignored) {
                    // Some places do not allow deleting.
                }
                call.reject(String.valueOf(error.getMessage()), error);
                return;
            }
            call.resolve(new JSObject().put("done", true));
        });
    }
}
