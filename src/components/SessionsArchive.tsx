import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Database,
  Download,
  FileJson,
  Layers,
  Play,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import type { RecordedSession } from '../types/ergometer';
import {
  exportAllTimeTrialBackupJSON,
  exportAllTimeTrialSessionsMasterCSV,
  exportTimeTrialSessionToCSV,
  exportTimeTrialSessionToJSON,
  formatTrialClock,
} from '../utils/timeTrialPhysics';
import { exportTimeTrialSessionToTCX } from '../utils/tcxExport';
import {
  formatStorageBytes,
  getStorageDiagnostics,
  type StorageDiagnostics,
} from '../utils/sessionDb';
import { GroupStudyPacingPanel } from './GroupStudyPacingPanel';
import { trackEvent } from '../utils/analytics';

interface SessionsArchiveProps {
  sessions: RecordedSession[];
  selectedSessionId: string | null;
  storageEngine?: 'IndexedDB' | 'localStorage';
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onImportSessions: (imported: RecordedSession[]) => void;
  onStartDemoRide?: () => void;
}

export const SessionsArchive: React.FC<SessionsArchiveProps> = ({
  sessions,
  selectedSessionId,
  storageEngine = 'IndexedDB',
  onSelectSession,
  onDeleteSession,
  onImportSessions,
  onStartDemoRide,
}) => {
  const [query, setQuery] = useState('');
  const [archiveTab, setArchiveTab] = useState<'list' | 'group'>('list');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [storageDiag, setStorageDiag] = useState<StorageDiagnostics | null>(null);
  const [importNotice, setImportNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(
    null
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    void getStorageDiagnostics(sessions.length).then((d) => {
      if (active) setStorageDiag(d);
    });
    return () => {
      active = false;
    };
  }, [sessions.length]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) =>
        s.subject.name.toLowerCase().includes(q) ||
        s.subject.subjectId.toLowerCase().includes(q) ||
        (s.subject.visitCondition || '').toLowerCase().includes(q) ||
        s.protocolName.toLowerCase().includes(q) ||
        s.deviceName.toLowerCase().includes(q) ||
        (s.subject.notes || '').toLowerCase().includes(q)
    );
  }, [sessions, query]);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      let list: RecordedSession[] = [];
      if (Array.isArray(parsed)) {
        list = parsed as RecordedSession[];
      } else if (parsed && typeof parsed === 'object') {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.sessions)) {
          list = obj.sessions as RecordedSession[];
        } else if (obj.id && obj.ttAnalysis && obj.samples) {
          list = [obj as unknown as RecordedSession];
        }
      }
      const valid = list
        .filter(
          (s) =>
            s &&
            typeof s.id === 'string' &&
            s.subject &&
            s.ttAnalysis &&
            Array.isArray(s.samples)
        )
        .map((s) => ({
          ...s,
          subject: {
            ...s.subject,
            heightCm: Number.isFinite(s.subject.heightCm) && s.subject.heightCm > 0 ? s.subject.heightCm : 176,
            heightUnit: s.subject.heightUnit === 'in' ? ('in' as const) : ('cm' as const),
          },
          gearShiftEvents: Array.isArray(s.gearShiftEvents) ? s.gearShiftEvents : [],
          eventMarkers: Array.isArray(s.eventMarkers) ? s.eventMarkers : [],
        }));
      if (valid.length === 0) {
        setImportNotice({
          tone: 'warn',
          text: 'No valid ErgoLab TT sessions found in selected JSON file.',
        });
      } else {
        const existingIds = new Set(sessions.map((s) => s.id));
        const seenInFile = new Set<string>();
        const dedupedValid = valid.filter((s) => {
          if (seenInFile.has(s.id)) return false;
          seenInFile.add(s.id);
          return true;
        });
        const newSessions = dedupedValid.filter((s) => !existingIds.has(s.id));
        const skippedCount = dedupedValid.length - newSessions.length;

        if (newSessions.length === 0) {
          setImportNotice({
            tone: 'warn',
            text: `All ${dedupedValid.length} trial${dedupedValid.length > 1 ? 's' : ''} in this backup are already in the archive.`,
          });
        } else {
          onImportSessions(newSessions);
          trackEvent('data_imported', { format: 'study_archive_json' });
          setImportNotice({
            tone: 'ok',
            text: `Restored ${newSessions.length} new Time Trial session${newSessions.length > 1 ? 's' : ''}${
              skippedCount > 0
                ? ` (${skippedCount} existing duplicate${skippedCount > 1 ? 's' : ''} skipped)`
                : ''
            }.`,
          });
        }
      }
    } catch {
      setImportNotice({
        tone: 'warn',
        text: 'Could not read JSON file — verify it is a valid ErgoLab TT backup.',
      });
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Bulk Export / Backup Bar */}
      <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-1 min-w-[220px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search athlete, ID, protocol, or notes…"
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
            />
          </div>
          <span className="text-xs font-mono text-neutral-500 tabular-nums whitespace-nowrap">
            {filtered.length} / {sessions.length} trials
            <span aria-hidden="true" className="mx-1.5 opacity-50">
              ·
            </span>
            {storageDiag?.engine || storageEngine}
            {storageDiag?.usedBytes != null ? ` (${formatStorageBytes(storageDiag.usedBytes)})` : ''}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sessions.length >= 2 && (
            <div className="inline-flex items-center p-0.5 rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs">
              <button
                type="button"
                onClick={() => setArchiveTab('list')}
                className={`px-2.5 py-1 rounded font-medium transition-colors ${
                  archiveTab === 'list'
                    ? 'bg-white dark:bg-[#1C1C22] text-neutral-900 dark:text-white shadow-2xs'
                    : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                Session List
              </button>
              <button
                type="button"
                onClick={() => setArchiveTab('group')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium transition-colors ${
                  archiveTab === 'group'
                    ? 'bg-white dark:bg-[#1C1C22] text-[#9B1B2B] dark:text-[#E64559] shadow-2xs'
                    : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                <Layers className="w-3 h-3" />
                Group Summary (Mean ± SD)
                {selectedIds.size >= 2 ? ` (${selectedIds.size})` : ''}
              </button>
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Upload className="w-3.5 h-3.5" />
            Import JSON
          </button>
          <button
            type="button"
            disabled={sessions.length === 0}
            onClick={() => exportAllTimeTrialBackupJSON(sessions)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
          >
            <FileJson className="w-3.5 h-3.5" />
            Backup JSON
          </button>
          <button
            type="button"
            disabled={sessions.length === 0}
            onClick={() => exportAllTimeTrialSessionsMasterCSV(sessions)}
            title="Export all sessions into one analysis-ready study table CSV (one row per trial)"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-semibold hover:opacity-90 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            Study Table CSV
          </button>
        </div>
      </div>

      {importNotice && (
        <div
          className={`rounded-md border px-3.5 py-2 text-xs flex items-center justify-between gap-2 ${
            importNotice.tone === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {importNotice.tone === 'ok' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            {importNotice.text}
          </span>
          <button
            type="button"
            onClick={() => setImportNotice(null)}
            className="text-xs underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {archiveTab === 'group' && sessions.length >= 2 ? (
        <GroupStudyPacingPanel sessions={filtered} selectedIds={selectedIds} />
      ) : (
        /* Sessions Table */
        <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <Database className="w-7 h-7 mx-auto text-neutral-400" />
              <div className="text-sm font-semibold text-neutral-900 dark:text-white">
                {sessions.length === 0 ? 'No Archived Time Trials Yet' : 'No Matching Trials'}
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto">
                Completed trials are saved automatically to local browser storage for offline access
                and past-performance Ghost Rider comparisons.
              </p>
              {sessions.length === 0 && (
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                  {onStartDemoRide && (
                    <button
                      type="button"
                      onClick={onStartDemoRide}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#9B1B2B] hover:bg-[#B22234] text-white text-xs font-semibold transition-colors"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Try 60s Demo Ride
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Restore Study Backup (JSON)
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
                  <tr>
                    {sessions.length >= 2 && (
                      <th className="w-9 pl-4 pr-1 py-2.5 text-center">
                        <input
                          type="checkbox"
                          aria-label="Select all visible trials for group summary"
                          checked={
                            filtered.length > 0 && filtered.every((s) => selectedIds.has(s.id))
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds(new Set(filtered.map((s) => s.id)));
                            } else {
                              setSelectedIds(new Set());
                            }
                          }}
                          className="accent-[#9B1B2B] rounded"
                        />
                      </th>
                    )}
                    <th className="text-left px-4 py-2.5 font-medium">Date</th>
                    <th className="text-left px-3 py-2.5 font-medium">Athlete</th>
                    <th className="text-left px-3 py-2.5 font-medium">Trial / Target</th>
                    <th className="text-right px-3 py-2.5 font-medium">Time</th>
                    <th className="text-right px-3 py-2.5 font-medium">Dist</th>
                    <th className="text-right px-3 py-2.5 font-medium">Work</th>
                    <th className="text-right px-3 py-2.5 font-medium">Avg Power</th>
                    <th className="text-right px-3 py-2.5 font-medium">Speed</th>
                    <th className="text-right px-3 py-2.5 font-medium">Shifts</th>
                    <th className="text-right px-4 py-2.5 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
                  {filtered.map((s) => {
                    const a = s.ttAnalysis;
                    const isSelected = s.id === selectedSessionId;
                    const isChecked = selectedIds.has(s.id);
                    return (
                      <tr
                        key={s.id}
                        className={`hover:bg-neutral-50/80 dark:hover:bg-neutral-800/35 ${
                          isSelected ? 'bg-[#9B1B2B]/5 dark:bg-[#9B1B2B]/10' : ''
                        }`}
                      >
                        {sessions.length >= 2 && (
                          <td className="pl-4 pr-1 py-2.5 text-center">
                            <input
                              type="checkbox"
                              aria-label={`Select ${s.subject.name || s.subject.subjectId || s.protocolName} for group summary`}
                              checked={isChecked}
                              onChange={(e) => {
                                setSelectedIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(s.id);
                                  else next.delete(s.id);
                                  return next;
                                });
                              }}
                              className="accent-[#9B1B2B] rounded"
                            />
                          </td>
                        )}
                        <td className="px-4 py-2.5 font-mono text-[11px] text-neutral-500 whitespace-nowrap">
                          {new Date(s.createdAtIso).toLocaleDateString()}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-neutral-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                            <span>{s.subject.name || 'Unnamed'}</span>
                            {s.subject.visitCondition && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#9B1B2B]/12 text-[#9B1B2B] dark:text-[#E64559]">
                                {s.subject.visitCondition}
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] font-mono text-neutral-500">
                            {s.subject.subjectId || '—'} · {s.subject.weightKg.toFixed(1)} kg
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-neutral-800 dark:text-neutral-200">
                            {s.protocolName}
                          </div>
                          <div className="text-[10.5px] text-neutral-500">
                            {s.trialConfig.courseProfile} · {s.deviceName}
                            {s.hudConditionLabel ? ` · HUD: ${s.hudConditionLabel}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                          {formatTrialClock(a.trialDurationSec, true)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {a.totalDistanceKm.toFixed(2)} km
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {a.totalWorkKj.toFixed(0)} kJ
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          <span className="font-semibold text-[#9B1B2B] dark:text-[#E64559]">
                            {a.meanPowerW.toFixed(0)} W
                          </span>
                          <span className="block text-[10px] text-neutral-500">
                            {a.meanPowerRelativeWkg.toFixed(2)} W/kg
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {a.meanSpeedKph.toFixed(1)} km/h
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {a.totalGearShifts}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => onSelectSession(s.id)}
                              title="Open Full Analysis"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-900 dark:text-white font-medium"
                            >
                              <BarChart3 className="w-3.5 h-3.5" />
                              Analyze
                            </button>
                            <button
                              type="button"
                              onClick={() => exportTimeTrialSessionToCSV(s)}
                              title="Export Session CSV"
                              className="p-1.5 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => exportTimeTrialSessionToTCX(s)}
                              title="Export Garmin TCX (GoldenCheetah / TrainingPeaks / Strava)"
                              className="px-1.5 py-1 rounded text-[10px] font-mono font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            >
                              TCX
                            </button>
                            <button
                              type="button"
                              onClick={() => exportTimeTrialSessionToJSON(s)}
                              title="Export Session JSON"
                              className="p-1.5 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            >
                              <FileJson className="w-3.5 h-3.5" />
                            </button>
                            {confirmDeleteId === s.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteSession(s.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="px-2 py-1 rounded bg-rose-600 text-white text-[11px] font-semibold"
                              >
                                Confirm
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(s.id)}
                                title="Delete Session"
                                className="p-1.5 rounded text-neutral-400 hover:text-rose-500 hover:bg-rose-500/10"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
