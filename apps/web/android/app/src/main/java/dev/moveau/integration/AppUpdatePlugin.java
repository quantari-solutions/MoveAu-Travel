package dev.moveau.integration;

import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * Lets the test app update itself: downloads the new APK from the MoveAU
 * GitHub release, checks it against the published SHA-256, and opens
 * Android's installer. Android then shows its own "Update this app?" screen;
 * the first time, it asks to allow installs from MoveAU Test. Android only
 * installs it over the old app if both were signed with the same key.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String ALLOWED_PREFIX = "https://github.com/quantari-solutions/MoveAu-Travel/releases/download/";

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        String sha256 = call.getString("sha256");
        if (url == null || !url.startsWith(ALLOWED_PREFIX)) {
            call.reject("Updates are only installed from the MoveAU release on GitHub.");
            return;
        }
        new Thread(() -> {
            try {
                File folder = new File(getContext().getCacheDir(), "updates");
                if (!folder.isDirectory() && !folder.mkdirs()) throw new Exception("Could not make a folder for the download.");
                File apk = new File(folder, "MoveAU-update.apk");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                HttpURLConnection connection = open(url);
                long total = connection.getContentLengthLong();
                try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(apk)) {
                    byte[] buffer = new byte[64 * 1024];
                    long done = 0;
                    int shown = -1;
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        digest.update(buffer, 0, read);
                        done += read;
                        if (total > 0) {
                            int percent = (int) (done * 100 / total);
                            if (percent != shown) {
                                shown = percent;
                                JSObject progress = new JSObject();
                                progress.put("percent", percent);
                                notifyListeners("progress", progress);
                            }
                        }
                    }
                } finally {
                    connection.disconnect();
                }
                if (sha256 != null && !sha256.isEmpty() && !hex(digest.digest()).equalsIgnoreCase(sha256)) {
                    //noinspection ResultOfMethodCallIgnored
                    apk.delete();
                    throw new Exception("The download was damaged (its checksum did not match). Try again.");
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().runOnUiThread(() -> {
                    try {
                        getContext().startActivity(intent);
                        JSObject result = new JSObject();
                        result.put("started", true);
                        call.resolve(result);
                    } catch (Exception error) {
                        call.reject("Android could not open its installer: " + error.getMessage());
                    }
                });
            } catch (Exception error) {
                call.reject(error.getMessage() == null ? "The download failed." : error.getMessage());
            }
        }).start();
    }

    /** Opens the address, following GitHub's redirects to its file servers (https only). */
    private static HttpURLConnection open(String address) throws Exception {
        String current = address;
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection connection = (HttpURLConnection) URI.create(current).toURL().openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(20_000);
            connection.setReadTimeout(60_000);
            connection.setRequestProperty("User-Agent", "MoveAU-Test-updater");
            int status = connection.getResponseCode();
            if (status >= 300 && status < 400) {
                String next = connection.getHeaderField("Location");
                connection.disconnect();
                if (next == null || !next.startsWith("https://")) throw new Exception("The download was redirected somewhere unexpected.");
                current = next;
                continue;
            }
            if (status != 200) {
                connection.disconnect();
                throw new Exception("The download failed (HTTP " + status + ").");
            }
            return connection;
        }
        throw new Exception("The download was redirected too many times.");
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) out.append(String.format(Locale.ROOT, "%02x", value));
        return out.toString();
    }
}
