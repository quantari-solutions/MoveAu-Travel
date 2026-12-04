# MoveAU Android release and updates

## First install

Use the signed `MoveAU-Android-0.1.0.apk` on a 64-bit ARM phone running Android 7.0 or later. Android presents its own installation prompt. MoveAU's planner runs on the phone with the included Sydney fixture data. The Windows preview is a separate local testing surface.

In the app, open **Preferences → App updates → Check for updates**. The app checks the latest stable Release on [quantari-solutions/MoveAu-Travel](https://github.com/quantari-solutions/MoveAu-Travel/releases) when you press the button. For a newer build, choose **Install update** and confirm in Android’s package installer. Android may first ask whether MoveAU can install an update from GitHub. The app verifies the APK size, SHA-256, package name, version and installed signing identity before handing it to the installer. Your preferences and saved trips stay with the same Android application ID and signer.

## Set up GitHub signing once

The original release key is a PKCS#12 file kept in the local workspace's private `work\moveau-signing` directory, outside the repository and source archive. Its password file is protected by Windows DPAPI for the Windows account that created it. The repository contains only the public certificate fingerprint. Keep this directory and a secure backup of the original key and password for future APKs. Android compares the key with the installed app on every upgrade. [Android app signing](https://developer.android.com/studio/publish/app-signing)

In PowerShell 7, start in the repository root under the original Windows account. After signing in to [GitHub CLI](https://cli.github.com/), run the setup once with the workspace signing directory.

```powershell
gh auth login
.\mobile\scripts\windows-signing.ps1 -Action ConfigureGitHub -SigningDirectory '..\moveau-signing'
```

The script configures `MOVEAU_ANDROID_KEYSTORE_BASE64` and `MOVEAU_ANDROID_KEYSTORE_PASSWORD` as GitHub Actions secrets for `quantari-solutions/MoveAu-Travel`. It sends the values directly to GitHub. The signing workflow verifies the APK against the original certificate before publishing.

## Publish an update

The GitHub workflow starts when you push a version tag. An ordinary code push can be used for review between releases. For the next version, run this in the repository root after you make your changes.

```powershell
node mobile/scripts/android-release.mjs version 0.1.1
git add -- mobile/app.json
git commit -m 'Bump MoveAU to 0.1.1'
git tag v0.1.1
git push origin HEAD
git push origin v0.1.1
```

If the branch has a different name on GitHub, push it to the branch you intend to use before the tag. The version helper increments the separate Android build number. GitHub verifies a newer version and build code, runs the tests, builds the APK, signs it with the original key and publishes it with `moveau-update.json`. After GitHub shows the release as published, open **App updates** on your phone and check again. To publish the first APK as well, push the local `v0.1.0` tag after configuring the signing secrets.

## Verification for 0.1.0

The signed APK passed Android release lint, signature and alignment checks. Its SHA-256 and byte size match the update manifest. All 41 repository tests passed, including the GitHub release metadata checks. The first upgrade on a physical phone can be verified after publishing a higher version to GitHub.

## Rebuild locally

Use Node 24, Temurin JDK 17, Android Platform 37.0, Build Tools 37.0.0, NDK 27.1.12297006 and CMake 3.22.1. Set `JAVA_HOME` and `ANDROID_HOME` for your SDK directories. On Windows, use a short checkout path and Ninja 1.13.2 in the SDK's `cmake\3.22.1\bin` directory to handle the generated C++ paths. [Ninja 1.13.2](https://github.com/ninja-build/ninja/releases/tag/v1.13.2)

Inside `mobile`, install from the lockfile, run Expo prebuild for Android and assemble an arm64 release. Gradle produces `app-release-unsigned.apk`. The local signing script's `Sign` action then aligns, signs and verifies it and writes the manifest. `docs/RUNBOOK.md` covers the offline fixture app and preview startup.

```powershell
cd mobile
npm ci --ignore-scripts
node node_modules/expo/bin/cli prebuild --platform android --no-install
cd android
.\gradlew.bat ':app:assembleRelease' '-PreactNativeArchitectures=arm64-v8a'
```

For the web preview, run `npm start` from the repository root if the Windows PC has restarted or the local server has stopped. Open [the MoveAU preview](http://127.0.0.1:4173/) on the same PC. The Android APK uses its own bundled planner and does not need that server.
