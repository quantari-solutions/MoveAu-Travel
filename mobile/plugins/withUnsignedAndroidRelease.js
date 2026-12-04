const { withAppBuildGradle } = require('expo/config-plugins');

module.exports = function withUnsignedAndroidRelease(config) {
  return withAppBuildGradle(config, current => {
    const gradle = current.modResults;
    if (gradle.language !== 'groovy') throw new Error('Review the Android release signing setup for this Gradle template.');
    if (process.platform === 'win32' && !gradle.contents.includes('CMAKE_OBJECT_PATH_MAX')) {
      // Allow CMake to shorten generated C++ object paths on Windows.
      gradle.contents = gradle.contents.replace(/^([ \t]*)defaultConfig \{(?=\r?$)/m,
        '$&\n$1    externalNativeBuild {\n$1        cmake {\n$1            arguments "-DCMAKE_OBJECT_PATH_MAX=180"\n$1        }\n$1    }');
    }
    const releaseBlock = /^([ \t]*)release[ \t]*\{[ \t]*\r?\n[\s\S]*?^\1\}/m;
    const release = gradle.contents.match(releaseBlock)?.[0];
    if (!release) throw new Error('The Expo Android release block could not be located.');
    if (/^[ \t]*signingConfig null[ \t]*$/m.test(release)) return current;
    const debugSigning = /^([ \t]*)signingConfig signingConfigs\.debug[ \t]*$/m;
    if (!debugSigning.test(release)) throw new Error('Review the Expo Android release signing template before building.');
    gradle.contents = gradle.contents.replace(releaseBlock, release.replace(debugSigning,
      '$1// MoveAU signs the completed APK with a dedicated release key.\n$1signingConfig null'));
    return current;
  });
};
