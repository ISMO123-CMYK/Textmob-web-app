import * as FileSystem from 'expo-file-system/legacy';

const APK_FILENAME = 'textmob-update.apk'; // Left by older versions.

export async function cleanTemporaryFiles() {
  try {
    if (!FileSystem.cacheDirectory) return;
    const entries = await FileSystem.readDirectoryAsync(FileSystem.cacheDirectory);
    for (const name of entries) {
      // Share receivers may read the file after the chooser has closed.
      const match = /^(?:textmob-|textmob_|share-|snap-|tts_)(\d{13})(?:\.[a-z0-9]+)?$/i.exec(name);
      if (name === APK_FILENAME || (match && Number(match[1]) < Date.now() - 86400000)) {
        await FileSystem.deleteAsync(FileSystem.cacheDirectory + name, { idempotent: true }).catch(() => {});
      }
    }
  } catch (e) { /* ignore */ }
}
