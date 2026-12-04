package expo.modules.moveauupdates

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.HttpsURLConnection

class MoveAUUpdateFileProvider : FileProvider()

class MoveAUUpdatesModule : Module() {
  private val busy = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("MoveAUUpdates")

    AsyncFunction("installedInfo") {
      val context = context()
      val installed = installedPackage(context)
      mapOf("packageName" to installed.packageName, "version" to installed.versionName,
        "versionCode" to installed.code())
    }

    AsyncFunction("requestInstallAccess") {
      val activity = appContext.currentActivity ?: throw UpdateError("Open MoveAU and try again.")
      if (Build.VERSION.SDK_INT < 26) return@AsyncFunction false
      if (activity.packageManager.canRequestPackageInstalls()) return@AsyncFunction false
      activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("install") { version: String, code: Int, bytes: Int, hash: String, promise: Promise ->
      if (!busy.compareAndSet(false, true)) {
        promise.reject("MOVEAU_UPDATE_BUSY", "An update is already in progress.", null)
        return@AsyncFunction
      }
      try {
        verifyInputs(version, code, bytes, hash)
        val context = context()
        val installed = installedPackage(context)
        if (code <= installed.code()) throw UpdateError("This APK is not newer than the installed version.")
        if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
          busy.set(false)
          promise.resolve("permission-required")
          return@AsyncFunction
        }

        val apk = prepareApk(context, installed, version, code, bytes, hash)
        val activity = appContext.currentActivity ?: throw UpdateError("Reopen MoveAU and tap Install update again.")
        activity.runOnUiThread {
          try {
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.moveau-updates", apk)
            val installer = Intent(Intent.ACTION_VIEW).apply {
              setDataAndType(uri, "application/vnd.android.package-archive")
              addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
              clipData = ClipData.newRawUri("MoveAU update", uri)
            }
            activity.startActivity(installer)
            promise.resolve("installer-opened")
          } catch (_: Exception) {
            promise.reject("MOVEAU_INSTALLER_UNAVAILABLE", "Android's package installer could not open the verified update.", null)
          } finally {
            busy.set(false)
          }
        }
      } catch (error: Exception) {
        busy.set(false)
        promise.reject("MOVEAU_UPDATE_FAILED", if (error is UpdateError) error.message else "The update could not be downloaded or verified.", null)
      }
    }
  }

  private fun context(): Context = appContext.reactContext ?: throw UpdateError("Open MoveAU and try again.")

  private fun verifyInputs(version: String, code: Int, bytes: Int, hash: String) {
    if (!VERSION.matches(version) || code < 1 || code > 2_100_000_000 || bytes < 1 || bytes > MAX_APK_BYTES || !SHA256.matches(hash)) {
      throw UpdateError("The Android update metadata is invalid.")
    }
  }

  @Suppress("DEPRECATION")
  private fun packageFlags() = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

  @Suppress("DEPRECATION")
  private fun installedPackage(context: Context): PackageInfo = context.packageManager.getPackageInfo(context.packageName, packageFlags())

  @Suppress("DEPRECATION")
  private fun PackageInfo.code(): Long = if (Build.VERSION.SDK_INT >= 28) longVersionCode else versionCode.toLong()

  @Suppress("DEPRECATION")
  private fun signers(info: PackageInfo): Set<String> {
    val certificates = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
    return certificates.orEmpty().map { MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).hex() }.toSet()
  }

  private fun prepareApk(context: Context, installed: PackageInfo, version: String, code: Int, bytes: Int, hash: String): File {
    val folder = File(context.cacheDir, "moveau-updates")
    if (!folder.isDirectory && !folder.mkdirs()) throw UpdateError("Could not create the app's private update cache.")
    val staged = File(folder, "pending.apk")
    val verified = File(folder, "update.apk")
    try {
      download(version, staged, bytes, hash)
      verifyArchive(context, installed, staged, version, code)
      if (verified.exists() && !verified.delete()) throw UpdateError("Could not replace the cached APK.")
      if (!staged.renameTo(verified)) throw UpdateError("Could not store the verified APK.")
      return verified
    } finally {
      if (staged.exists()) staged.delete()
    }
  }

  @Suppress("DEPRECATION")
  private fun verifyArchive(context: Context, installed: PackageInfo, file: File, version: String, code: Int) {
    val candidate = context.packageManager.getPackageArchiveInfo(file.path, packageFlags())
      ?: throw UpdateError("Android could not read the downloaded APK.")
    if (candidate.packageName != installed.packageName || candidate.versionName != version || candidate.code() != code.toLong()) {
      throw UpdateError("The downloaded APK does not identify itself as this newer MoveAU release.")
    }
    val existing = signers(installed)
    if (existing.isEmpty() || signers(candidate) != existing) throw UpdateError("The APK was signed with a different key than this installation.")
  }

  private fun download(version: String, target: File, bytes: Int, hash: String) {
    val initial = URL("https://github.com/quantari-solutions/MoveAu-Travel/releases/download/v$version/MoveAU-Android-$version.apk")
    val deadline = SystemClock.elapsedRealtime() + 8 * 60 * 1000
    val response = openDownload(initial, initial, 0)
    try {
      val declared = response.contentLengthLong
      if (declared >= 0 && declared != bytes.toLong()) throw UpdateError("The APK size differs from the release manifest.")
      var total = 0L
      val checksum = MessageDigest.getInstance("SHA-256")
      response.inputStream.use { input ->
        target.outputStream().buffered().use { output ->
          val chunk = ByteArray(64 * 1024)
          while (true) {
            if (SystemClock.elapsedRealtime() > deadline) throw UpdateError("The Android update download timed out.")
            val count = input.read(chunk)
            if (count < 0) break
            total += count
            if (total > bytes) throw UpdateError("The APK exceeded its declared size.")
            checksum.update(chunk, 0, count)
            output.write(chunk, 0, count)
          }
        }
      }
      if (total != bytes.toLong() || checksum.digest().hex() != hash) throw UpdateError("The downloaded APK failed its checksum check.")
    } finally {
      response.disconnect()
    }
  }

  private fun openDownload(url: URL, initial: URL, hops: Int): HttpsURLConnection {
    val github = url.toExternalForm() == initial.toExternalForm()
    val releaseStorage = url.host in setOf("release-assets.githubusercontent.com", "objects.githubusercontent.com")
    if (hops > 5 || url.protocol != "https" || url.port !in setOf(-1, 443) || url.userInfo != null || (!github && !releaseStorage)) {
      throw UpdateError("GitHub redirected the APK outside its release download hosts.")
    }
    val connection = (url.openConnection() as HttpsURLConnection).apply {
      instanceFollowRedirects = false
      connectTimeout = 15000
      readTimeout = 30000
      setRequestProperty("Accept-Encoding", "identity")
      setRequestProperty("User-Agent", "MoveAU Android")
    }
    var keep = false
    try {
      when (connection.responseCode) {
        200 -> { keep = true; return connection }
        301, 302, 303, 307, 308 -> {
          val location = connection.getHeaderField("Location") ?: throw UpdateError("The APK redirect address is missing.")
          return openDownload(URL(url, location), initial, hops + 1)
        }
        else -> throw UpdateError("GitHub could not serve the APK. Try again later.")
      }
    } finally {
      if (!keep) connection.disconnect()
    }
  }

  private fun ByteArray.hex() = joinToString("") { "%02x".format(it.toInt() and 0xff) }

  private class UpdateError(message: String) : Exception(message)

  companion object {
    private const val MAX_APK_BYTES = 250 * 1024 * 1024
    private val VERSION = Regex("(0|[1-9]\\d{0,3})\\.(0|[1-9]\\d{0,3})\\.(0|[1-9]\\d{0,3})")
    private val SHA256 = Regex("[a-f0-9]{64}")
  }
}
