package dev.moveau.integration;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // The test app's own plugin for installing updates from inside the app (AppUpdatePlugin.java).
        registerPlugin(AppUpdatePlugin.class);
        // Plays spoken guidance so other audio ducks instead of stopping (SpokenAudioPlugin.java).
        registerPlugin(SpokenAudioPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
