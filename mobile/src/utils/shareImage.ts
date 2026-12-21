import { Platform, Share } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import * as FS from 'expo-file-system/legacy';

const formats: Record<string, string> = {
  jpeg: 'jpg', jpg: 'jpg', png: 'png', gif: 'gif', webp: 'webp', heic: 'heic', heif: 'heif', avif: 'avif',
};

export async function shareImage(source: string) {
  const name = 'textmob-' + Date.now();
  const suffix = source.split(/[?#]/)[0].split('.').pop()?.toLowerCase() || '';
  if (Platform.OS === 'web') {
    const response = await fetch(source);
    if (!response.ok) throw Error('Could not load the image.');
    const blob = await response.blob();
    const ext = formats[blob.type.split('/')[1]] || formats[suffix];
    if (!ext || !blob.size) throw Error('Invalid image.');
    const file = new File([blob], name + '.' + ext, { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) });
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    return;
  }

  // Keep the rest of the app usable in development clients built before expo-sharing.
  if (!requireOptionalNativeModule('ExpoSharing') && Platform.OS === 'android') {
    throw Error('Install the updated Textmob build to share image files.');
  }
  const temp = FS.cacheDirectory + name;
  let ext = formats[suffix] || 'jpg';
  if (/^https?:\/\//i.test(source)) {
    const result = await FS.downloadAsync(source, temp);
    const mime = result.mimeType?.split(';')[0].toLowerCase();
    if (result.status !== 200 || (mime && mime !== 'application/octet-stream' && !mime.startsWith('image/'))) {
      await FS.deleteAsync(temp, { idempotent: true });
      throw Error('Could not load the image.');
    }
    ext = formats[mime?.split('/')[1] || ''] || ext;
  } else if (/^(file|content):\/\//.test(source)) {
    await FS.copyAsync({ from: source, to: temp });
  } else throw Error('Unsupported image location.');
  const uri = temp + '.' + ext;
  await FS.moveAsync({ from: temp, to: uri });
  // The receiving app may read the URI after the chooser closes.
  if (Platform.OS === 'ios') return Share.share({ url: uri });
  const sharing = await import('expo-sharing');
  return sharing.shareAsync(uri, { mimeType: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) });
}
