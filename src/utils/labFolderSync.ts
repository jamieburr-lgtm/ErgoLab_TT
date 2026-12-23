import type { RecordedSession } from '../types/ergometer';
import {
  buildTimeTrialSessionCSVString,
  getTimeTrialExportBasename,
} from './timeTrialPhysics';

interface FileSystemWritableLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

interface FileSystemFileHandleLike {
  createWritable(): Promise<FileSystemWritableLike>;
}

export interface FileSystemDirectoryHandleLike {
  name: string;
  getFileHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<FileSystemFileHandleLike>;
}

interface WindowWithDirectoryPicker {
  showDirectoryPicker?: (options?: {
    id?: string;
    mode?: 'read' | 'readwrite';
  }) => Promise<FileSystemDirectoryHandleLike>;
}

/**
 * Returns true when the browser supports Chrome/Edge File System Access API
 * for zero-friction auto-saving completed trials into a local laboratory folder.
 */
export function isLabFolderSyncSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as unknown as WindowWithDirectoryPicker).showDirectoryPicker === 'function';
}

export async function pickLabOutputFolder(): Promise<{
  handle: FileSystemDirectoryHandleLike | null;
  error?: string;
}> {
  if (!isLabFolderSyncSupported()) {
    return {
      handle: null,
      error:
        'Direct folder auto-save requires desktop Chrome or Edge (standalone window). Use the 1-click CSV/JSON export prompt instead.',
    };
  }
  try {
    const picker = (window as unknown as WindowWithDirectoryPicker).showDirectoryPicker!;
    const handle = await picker({ id: 'ergolab-tt-output', mode: 'readwrite' });
    return { handle };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { handle: null };
    }
    return {
      handle: null,
      error:
        msg.includes('Cross origin') || msg.includes('frame')
          ? 'Folder picker is blocked inside an embedded preview frame — install or open ErgoLab TT in its own Chrome tab to auto-save directly to a lab folder.'
          : msg || 'Could not open local lab folder.',
    };
  }
}

/**
 * Automatically writes both CSV and JSON archival files for a completed trial
 * straight into the researcher's chosen local lab folder.
 */
export async function autoSaveSessionToLabFolder(
  dirHandle: FileSystemDirectoryHandleLike,
  session: RecordedSession
): Promise<{ ok: boolean; files: string[]; error?: string }> {
  try {
    const base = getTimeTrialExportBasename(session);
    const csvName = `${base}.csv`;
    const jsonName = `${base}.json`;

    const csvFile = await dirHandle.getFileHandle(csvName, { create: true });
    const csvWriter = await csvFile.createWritable();
    await csvWriter.write(buildTimeTrialSessionCSVString(session));
    await csvWriter.close();

    const jsonFile = await dirHandle.getFileHandle(jsonName, { create: true });
    const jsonWriter = await jsonFile.createWritable();
    await jsonWriter.write(JSON.stringify(session, null, 2));
    await jsonWriter.close();

    return { ok: true, files: [csvName, jsonName] };
  } catch (err) {
    return {
      ok: false,
      files: [],
      error: err instanceof Error ? err.message : 'Failed to write session files to folder.',
    };
  }
}
