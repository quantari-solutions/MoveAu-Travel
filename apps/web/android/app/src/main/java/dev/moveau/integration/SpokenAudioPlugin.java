package dev.moveau.integration;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.util.Base64;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

/**
 * Plays MoveAU's spoken guidance so that other audio — music, a podcast, a
 * YouTube video — ducks (drops in volume for a moment and then comes back)
 * instead of being stopped, the way a car's navigation app behaves.
 *
 * duck() asks Android for transient "may duck" audio focus with the
 * navigation-guidance usage, so the other app lowers rather than pauses;
 * play() plays an MP3 (handed over as base64) while that focus is held;
 * unduck() gives the focus back so the other app returns to full volume by
 * itself. The audio bytes come from the web layer for this one announcement:
 * they are written to a temporary file that is deleted as soon as it has
 * played, and nothing is stored or sent anywhere.
 */
@CapacitorPlugin(name = "SpokenAudio")
public class SpokenAudioPlugin extends Plugin {

    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private MediaPlayer player;
    private PluginCall playCall;

    @Override
    public void load() {
        audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
    }

    @PluginMethod
    public void duck(PluginCall call) {
        if (audioManager == null) {
            call.resolve();
            return;
        }
        AudioAttributes attributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build();
        focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            .setAudioAttributes(attributes)
            .build();
        audioManager.requestAudioFocus(focusRequest);
        call.resolve();
    }

    @PluginMethod
    public void unduck(PluginCall call) {
        abandonFocus();
        call.resolve();
    }

    @PluginMethod
    public void play(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("There was no audio to play.");
            return;
        }
        // End any clip still playing, resolving its call cleanly first.
        releasePlayer();
        finishPlayCall(true);
        File file = null;
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            file = File.createTempFile("moveau-speak", ".mp3", getContext().getCacheDir());
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
            }
            final File audioFile = file;
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build());
            mp.setDataSource(audioFile.getAbsolutePath());
            player = mp;
            playCall = call;
            mp.setOnCompletionListener(p -> {
                audioFile.delete();
                releasePlayer();
                finishPlayCall(true);
            });
            mp.setOnErrorListener((p, what, extra) -> {
                audioFile.delete();
                releasePlayer();
                finishPlayCall(false);
                return true;
            });
            mp.setOnPreparedListener(MediaPlayer::start);
            mp.prepareAsync();
        } catch (Exception error) {
            if (file != null) {
                file.delete();
            }
            releasePlayer();
            call.reject("The announcement could not play.");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        releasePlayer();
        finishPlayCall(true);
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        releasePlayer();
        abandonFocus();
    }

    private void releasePlayer() {
        if (player != null) {
            try {
                player.stop();
            } catch (IllegalStateException ignored) {
                // Already stopped; nothing to do.
            }
            player.release();
            player = null;
        }
    }

    private void abandonFocus() {
        if (audioManager != null && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
            focusRequest = null;
        }
    }

    private void finishPlayCall(boolean resolved) {
        if (playCall == null) {
            return;
        }
        PluginCall call = playCall;
        playCall = null;
        if (resolved) {
            call.resolve();
        } else {
            call.reject("The announcement stopped before it finished.");
        }
    }
}
