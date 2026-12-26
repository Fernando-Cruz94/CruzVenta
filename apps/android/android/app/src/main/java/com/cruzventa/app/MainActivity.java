package com.cruzventa.app;

import android.os.Bundle;
import android.os.Environment;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        if (savedInstanceState == null) deleteCameraLeftovers();
        registerPlugin(BackupFilesPlugin.class);
        registerPlugin(SharedFilesPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    /** The camera leaves a full-size file per photo; the app already keeps its own small copy. */
    private void deleteCameraLeftovers() {
        File folder = getExternalFilesDir(Environment.DIRECTORY_PICTURES);
        File[] files = folder == null ? null : folder.listFiles((dir, name) -> name.startsWith("JPEG_"));
        if (files == null) return;
        for (File file : files) file.delete();
    }
}
