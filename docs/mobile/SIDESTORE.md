# MoveAU on an iPhone with SideStore

[SideStore](https://sidestore.io) installs apps on an iPhone without the App Store, signed with your own Apple ID. MoveAU publishes a **SideStore source**: SideStore reads it to install MoveAU and to offer every new build as an update.

**Source address** (add this in SideStore):

```
https://github.com/quantari-solutions/MoveAu-Travel/releases/download/sideload/source.json
```

**Status:** builds have been published since 7 December 2026: 0.2.1 first, 0.2.2 (the fix for screens scrolling sideways), then 0.2.3 (natural voice, live understanding while you speak, and "Did you mean" choices). Each published .ipa was checked against the source (checksum, size, version, build number, bundle ID and permissions). The app has been installed on an iPhone through SideStore and a demo trip tried by voice, which led to the natural-voice and "Did you mean" changes in 0.2.3.

These are **test builds on demonstration data**. Nothing in them is live, so don't use them for travel decisions. They are not the App Store release (see the [release guide](APP-STORE-RELEASE.md)).

## Install

On the iPhone, with SideStore already working:

1. Open SideStore and go to **Sources**.
2. Tap **+**, paste the source address above and add it. SideStore shows "MoveAU test builds".
3. Open the source, then **MoveAU**, and tap **Free** (or **Get**) to install.
4. The first time you open MoveAU, iOS asks for the microphone, speech recognition and location only when you use those features.

Install from the source, not from a downloaded .ipa file: SideStore links an app to its source only when it installs it from there, and only then offers updates.

## Updates

Every push to the app's code on `main` (or on the current development branch) builds a new version. SideStore shows it under **My Apps** with an **Update** button. Pull down on My Apps to check now.

Each build's version is `<major>.<minor>.<build number>`, for example `0.2.14`. SideStore offers an update only when this number goes up, so build numbers always increase.

### Free Apple ID limits

These come from Apple and SideStore, not from MoveAU:

- Apps signed with a free Apple ID stop opening after **7 days** unless SideStore refreshes them. Keep SideStore's usual refresh going.
- A free Apple ID can have only **3 sideloaded apps active** at once, SideStore included.
- A paid Apple Developer account lifts both limits.

## How a build is made

The workflow `.github/workflows/ios-sideload.yml` runs on a GitHub-hosted Mac:

1. Builds the web layer as the demo build (`npm run build:app`) and copies it into the iOS project (`cap sync ios`).
2. Builds the app with Xcode, **unsigned**. SideStore signs it on the phone with your Apple ID.
3. Packs it into `MoveAU-<version>.ipa`.
4. Writes `source.json` with `apps/web/scripts/sideload-source.ts`.
5. Puts the .ipa, the icon and `source.json` on the **sideload** release, then removes older .ipa files.

Before it installs a build, SideStore checks it against the source: the bundle ID, the version and build number, the file size, the SHA-256 checksum, and every privacy permission the app asks for. The script takes all of these from the built app and the .ipa itself, so they always match.

The **sideload** release is marked as a pre-release. The MoveAU 0.1.0 Android app checks the repository's latest full release for its updates, and a pre-release never counts as that.

## Who can get it

The repository is public, so anyone with the source address can install these test builds. They contain no keys or personal data: the demo build runs entirely on the phone, on demonstration data. To stop publishing, disable the workflow in GitHub (Actions, "iOS build for SideStore", Disable workflow) and delete the **sideload** release.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| SideStore cannot add the source | Check the address. Opened in Safari, it should download a small file called `source.json`. |
| "Checksum mismatch", or the size does not match | A new build was published while yours downloaded. Pull down on Sources to refresh, then update again. |
| No update appears after a push | The build takes about 5 minutes (the first took 3). Check the workflow run under GitHub Actions. Then pull down on My Apps. |
| The app stops opening after a week | SideStore has not refreshed it. Open SideStore and refresh the app. |
| The voice sounds robotic | The iPhone's small built-in voices do. In the iPhone's Settings, search for "Voices", open English, and download a Premium or Enhanced voice, such as Lee or Karen (Australia). MoveAU then uses it automatically, or you can pick it in Profile, under Ask MoveAU. |
| The microphone or speech does not work | Check that MoveAU is allowed the microphone and speech recognition in the iPhone's Settings. Typing still works. |
