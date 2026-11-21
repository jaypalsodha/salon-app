import { Platform } from 'react-native';
import { cacheDirectory, documentDirectory, EncodingType, writeAsStringAsync, copyAsync } from 'expo-file-system/legacy';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

function downloadWebBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function downloadWebText(filename: string, contents: string, mime: string) {
  downloadWebBlob(filename, new Blob([contents], { type: mime }));
}

async function shareNativeFile(uri: string, mimeType: string, dialogTitle: string) {
  const available = await Sharing.isAvailableAsync();
  if (!available) {
    throw new Error('Sharing is not available on this device');
  }
  await Sharing.shareAsync(uri, { mimeType, dialogTitle, UTI: mimeType });
}

export async function saveTextExport(filename: string, contents: string, mime: string) {
  if (Platform.OS === 'web') {
    downloadWebText(filename, contents, mime);
    return;
  }
  const directory = cacheDirectory || documentDirectory;
  if (!directory) throw new Error('Could not open a place to save the file');
  const uri = `${directory}${filename}`;
  await writeAsStringAsync(uri, contents, { encoding: EncodingType.UTF8 });
  await shareNativeFile(uri, mime, filename);
}

export async function savePdfBytes(filename: string, bytes: Uint8Array) {
  const targetName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  if (Platform.OS === 'web') {
    downloadWebBlob(targetName, new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    return;
  }
  const directory = cacheDirectory || documentDirectory;
  if (!directory) throw new Error('Could not open a place to save the file');
  const uri = `${directory}${targetName}`;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  const base64 = globalThis.btoa(binary);
  await writeAsStringAsync(uri, base64, { encoding: EncodingType.Base64 });
  await shareNativeFile(uri, 'application/pdf', targetName);
}

export async function saveHtmlPdfExport(filename: string, html: string) {
  const targetName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  if (Platform.OS === 'web') {
    // expo-print on web only opens window.print(); callers should use savePdfBytes instead.
    throw new Error('Use savePdfBytes on web');
  }
  const file = await Print.printToFileAsync({ html });
  const directory = cacheDirectory || documentDirectory;
  let uri = file.uri;
  if (directory) {
    const dest = `${directory}${targetName}`;
    try {
      await copyAsync({ from: file.uri, to: dest });
      uri = dest;
    } catch {
      uri = file.uri;
    }
  }
  await shareNativeFile(uri, 'application/pdf', targetName);
}
