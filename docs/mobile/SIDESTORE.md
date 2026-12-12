# MoveAU on an iPhone with SideStore

[SideStore](https://sidestore.io) installs apps on an iPhone without the App Store, signed with your own Apple ID. MoveAU publishes a **SideStore source**: SideStore reads it to install MoveAU and to offer every new build as an update.

**Source address** (add this in SideStore):

```
https://github.com/quantari-solutions/MoveAu-Travel/releases/download/sideload/source.json
```

**Status:** builds have been published since 7 December 2026: 0.2.1 first, 0.2.2 (the fix for screens scrolling sideways), then 0.2.3 (natural voice, live understanding while you speak, and "Did you mean" choices). Each published .ipa was checked against the source (checksum, size, version, build number, bundle ID and permissions). The app has been installed on an iPhone through SideStore and a demo trip tried by voice, which led to the natural-voice and "Did you mean" changes in 0.2.3. From 0.2.6 (8 Dec 2026) the builds get their data from the MoveAU test server, and 0.2.8 adds the first-choice cuisine in Profile. 0.2.28 (8 Dec 2026) is the first with the full-screen map, directions, in-app update notices and Send report, and the first numbered the same as the Android build.

These are **test builds**. Since 0.2.6 they show live Transport for NSW car parks, traffic hazards and train and Metro positions, NSW fuel prices and City of Melbourne parking sensors from the MoveAU test server on Render ([details](../deployment/RENDER.md)). With the server in live mode, nothing is demonstration data: a layer without a connected provider shows nothing rather than samples. Builds from this change on add a full-screen map that follows your location, turn-by-turn directions with live incidents on the route, in-app update notices and **Send report** ([navigation and reports](../mobile/NAVIGATION-AND-REPORTS.md)). The test server sleeps when nobody uses it, so the first screen after a quiet spell can take up to a minute to load. Don't use these builds for travel decisions. They are not the App Store release (see the [release guide](APP-STORE-RELEASE.md)).

## Install

On the iPhone, with SideStore already working:

1. Open SideStore and go to **Sources**.
2. Tap **+**, paste the source address above and add it. SideStore shows "MoveAU test builds".
3. Open the source, then **MoveAU**, and tap **Free** (or **Get**) to install.
4. The first time you open MoveAU, iOS asks for the microphone, speech recognition and location only when you use those features.

Install from the source, not from a downloaded .ipa file: SideStore links an app to its source only when it installs it from there, and only then offers updates.

## Updates

Every push to the app's code on `main` (or on the current development branch) builds a new version. SideStore shows it under **My Apps** with an **Update** button. Pull down on My Apps to check now.

Each build's version is `<major>.<minor>.<build number>`, for example `0.2.30`. The build number is the number of commits, shared with the Android build of the same commit (see [Version numbers](ANDROID-TEST.md#version-numbers)); it never goes down. SideStore offers an update only when this number goes up.

MoveAU also tells you itself: a few seconds after it opens it asks the MoveAU server for the newest build (read from `source.json`), and when there is one a strip and **Profile, App updates** offer **Update in SideStore**, which opens SideStore. If SideStore doesn't open, open it yourself and pull down on My Apps.

### Free Apple ID limits

These come from Apple and SideStore, not from MoveAU:

- Apps signed with a free Apple ID stop opening after **7 days** unless SideStore refreshes them. Keep SideStore's usual refresh going.
- A free Apple ID can have only **3 sideloaded apps active** at once, SideStore included.
- A paid Apple Developer account lifts both limits.

## How a build is made

The workflow `.github/workflows/ios-sideload.yml` runs on a GitHub-hosted Mac:

1. Builds the web layer (`npm run build:app`) with `VITE_API_BASE` set to the test server (`MOVEAU_API_BASE` in the workflow), and copies it into the iOS project (`cap sync ios`). With `MOVEAU_API_BASE` empty, the app is built on its built-in demonstration data instead.
2. Builds the app with Xcode, **unsigned**. SideStore signs it on the phone with your Apple ID.
3. Packs it into `MoveAU-<version>.ipa`.
4. Writes `source.json` with `apps/web/scripts/sideload-source.ts`.
5. Puts the .ipa, the icon and `source.json` on the **sideload** release, then removes older .ipa files.

Before it installs a build, SideStore checks it against the source: the bundle ID, the version and build number, the file size, the SHA-256 checksum, and every privacy permission the app asks for. The script takes all of these from the built app and the .ipa itself, so they always match.

The **sideload** release is marked as a pre-release. The MoveAU 0.1.0 Android app checks the repository's latest full release for its updates, and a pre-release never counts as that.

## Who can get it

The repository is public, so anyone with the source address can install these test builds. They contain no keys or personal data: the keys stay on the test server, and the app only knows the server's address. Anyone who installs a build uses the test server too. To stop publishing, disable the workflow in GitHub (Actions, "iOS build for SideStore", Disable workflow) and delete the **sideload** release.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| SideStore cannot add the source | Check the address. Opened in Safari, it should download a small file called `source.json`. |
| "Checksum mismatch", or the size does not match | A new build was published while yours downloaded. Pull down on Sources to refresh, then update again. |
| No update appears after a push | The build takes about 5 minutes (the first took 3). Check the workflow run under GitHub Actions. Then pull down on My Apps. |
| The app stops opening after a week | SideStore has not refreshed it. Open SideStore and refresh the app. |
| The voice sounds robotic | The iPhone's small built-in voices do. In the iPhone's Settings, search for "Voices", open English, and download a Premium or Enhanced voice, such as Lee or Karen (Australia). MoveAU then uses it automatically, or you can pick it in Profile, under Ask MoveAU. |
| The microphone or speech does not work | Check that MoveAU is allowed the microphone and speech recognition in the iPhone's Settings. Typing still works. |
