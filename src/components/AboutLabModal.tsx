import React, { useEffect, useState } from 'react';
import { BookOpen, Building2, Check, Coffee, Copy, ExternalLink, RefreshCw, X, Zap } from 'lucide-react';
import {
  DEFAULT_LAB_BRANDING,
  GUELPH_HPL_PRESET,
  ORIGIN_LAB_FULL,
  SOFTWARE_NAME,
  SOFTWARE_VERSION,
  getApaCitation,
  getBibtexCitation,
  getDisplayLabTitle,
  loadCompanionWingateUrl,
  saveCompanionWingateUrl,
  type LabBrandingConfig,
} from '../utils/labBranding';
import { isAnalyticsEnabled, setAnalyticsEnabled, trackEvent } from '../utils/analytics';
import {
  applyPendingPwaUpdate,
  checkForPwaUpdate,
  setPwaAutoUpdatesEnabled,
  usePwaUpdateState,
} from '../utils/pwaUpdateManager';

export type AboutLabModalTab = 'about' | 'branding';

interface AboutLabModalProps {
  open: boolean;
  initialTab?: AboutLabModalTab;
  onClose: () => void;
  branding: LabBrandingConfig;
  onUpdateBranding: (next: LabBrandingConfig) => void;
  onCompanionUrlChange?: (url: string) => void;
  isTrialRunning?: boolean;
}

export const AboutLabModal: React.FC<AboutLabModalProps> = ({
  open,
  initialTab = 'about',
  onClose,
  branding,
  onUpdateBranding,
  onCompanionUrlChange,
  isTrialRunning = false,
}) => {
  const [tab, setTab] = useState<AboutLabModalTab>(initialTab);
  const [copiedKey, setCopiedKey] = useState<'apa' | 'bibtex' | null>(null);
  const [analyticsEnabled, setAnalyticsEnabledState] = useState<boolean>(() =>
    isAnalyticsEnabled()
  );
  const pwaUpdate = usePwaUpdateState();
  const [wingateUrl, setWingateUrl] = useState<string>(() => loadCompanionWingateUrl());
  const [wingateUrlDraft, setWingateUrlDraft] = useState<string>(() => loadCompanionWingateUrl());
  const [editingWingateUrl, setEditingWingateUrl] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setCopiedKey(null);
      setAnalyticsEnabledState(isAnalyticsEnabled());
      const currentUrl = loadCompanionWingateUrl();
      setWingateUrl(currentUrl);
      setWingateUrlDraft(currentUrl);
      setEditingWingateUrl(false);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const apaCitation = getApaCitation();
  const bibtexCitation = getBibtexCitation();

  const handleCopy = async (text: string, key: 'apa' | 'bibtex') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2200);
    } catch {
      // Fallback if clipboard API unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/70 backdrop-blur-xs p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="About ErgoLab TT and Lab Header Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header & Segmented Tabs */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => setTab('about')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'about'
                  ? 'bg-white dark:bg-[#1C1C22] text-neutral-900 dark:text-white shadow-2xs'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              About &amp; Cite
            </button>
            <button
              type="button"
              onClick={() => setTab('branding')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'branding'
                  ? 'bg-white dark:bg-[#1C1C22] text-neutral-900 dark:text-white shadow-2xs'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              Custom Lab Header
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-md text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {tab === 'about' ? (
            <>
              {/* Origin Attribution */}
              <div className="flex items-start gap-4 pb-4 border-b border-neutral-200 dark:border-neutral-800">
                <div className="bg-white rounded-md px-2.5 py-2 border border-neutral-200 dark:border-neutral-700 shrink-0">
                  <img
                    src="/assets/aistudio/HPL_Logo_847fa1d2.jpg"
                    alt={ORIGIN_LAB_FULL}
                    referrerPolicy="no-referrer"
                    className="h-12 w-auto object-contain block"
                  />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-neutral-900 dark:text-white">
                    {SOFTWARE_NAME}
                  </h2>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    Browser-based cycling Time Trial ergometer controller, immersive 3D Athlete HUD,
                    and real-time telemetry analyzer for smart trainers and laboratory ergometers
                    (Wahoo KICKR Bike, FTMS, Lode, Velotron) with Torque Verification and Power
                    Pedal cross-checking.
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 pt-1">
                    Developed by the{' '}
                    <span className="font-medium text-neutral-800 dark:text-neutral-200">
                      Human Performance &amp; Health Research Laboratory
                    </span>
                    , University of Guelph.
                  </p>
                  <p className="text-[11px] text-neutral-400 dark:text-neutral-500">
                    Designed by Jamie Burr
                  </p>
                </div>
              </div>

              {/* App Version & Automatic Updates Toggle (Default ON; pausable during a study) */}
              <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 px-3.5 py-3 space-y-2.5">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 text-xs font-medium text-neutral-900 dark:text-neutral-100">
                      <span>Automatic Updates</span>
                      <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                        v{SOFTWARE_VERSION}
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      {pwaUpdate.autoUpdatesEnabled
                        ? `Updates install automatically when idle (never mid-trial or while inspecting a finished trace). Pause to lock v${SOFTWARE_VERSION} across an active study.`
                        : `Updates are paused — this workstation stays locked on v${SOFTWARE_VERSION} for study consistency until you resume or apply a waiting build.`}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pwaUpdate.autoUpdatesEnabled}
                    aria-label="Toggle automatic updates"
                    onClick={() => setPwaAutoUpdatesEnabled(!pwaUpdate.autoUpdatesEnabled)}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors mt-0.5 ${
                      pwaUpdate.autoUpdatesEnabled
                        ? 'bg-[#9B1B2B] border-[#9B1B2B]'
                        : 'bg-neutral-300 dark:bg-neutral-700 border-neutral-300 dark:border-neutral-600'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                        pwaUpdate.autoUpdatesEnabled ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200/80 dark:border-neutral-800/80 text-[11px]">
                  <span
                    className={
                      !pwaUpdate.autoUpdatesEnabled && pwaUpdate.updateAvailable
                        ? 'text-amber-700 dark:text-amber-300 font-medium'
                        : 'text-neutral-500 dark:text-neutral-400'
                    }
                  >
                    {pwaUpdate.statusMessage ||
                      (pwaUpdate.updateAvailable
                        ? pwaUpdate.autoUpdatesEnabled
                          ? 'New build queued — will apply automatically once idle'
                          : 'New build waiting while updates are paused'
                        : pwaUpdate.autoUpdatesEnabled
                          ? 'Auto-updates active when idle'
                          : `Version locked at v${SOFTWARE_VERSION}`)}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {!pwaUpdate.autoUpdatesEnabled && pwaUpdate.updateAvailable ? (
                      <button
                        type="button"
                        disabled={isTrialRunning || pwaUpdate.applying}
                        onClick={() => applyPendingPwaUpdate()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#9B1B2B] hover:bg-[#B22234] text-white font-semibold transition-colors disabled:opacity-45"
                        title={
                          isTrialRunning
                            ? 'Finish or stop the active trial before reloading to update'
                            : 'Apply the waiting build and reload now'
                        }
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${pwaUpdate.applying ? 'animate-spin' : ''}`}
                        />
                        {pwaUpdate.applying ? 'Reloading…' : 'Apply & Reload'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={pwaUpdate.checking}
                        onClick={() => void checkForPwaUpdate()}
                        className="inline-flex items-center gap-1 text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white font-medium transition-colors disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${pwaUpdate.checking ? 'animate-spin' : ''}`}
                        />
                        {pwaUpdate.checking ? 'Checking…' : 'Check for updates'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Open Lab Adoption Note */}
              <div className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1.5 leading-relaxed">
                <div className="font-semibold text-neutral-900 dark:text-white">
                  Built for Multi-Lab Use &amp; Local Privacy
                </div>
                <p>
                  All hardware control, torque calculations, and participant archives run locally in
                  your browser with no cloud accounts or external telemetry servers. Adopting labs
                  can set their own lab name for participant reports and the Athlete HUD under{' '}
                  <button
                    type="button"
                    onClick={() => setTab('branding')}
                    className="text-[#9B1B2B] dark:text-[#E64559] font-medium hover:underline"
                  >
                    Custom Lab Header
                  </button>
                  .
                </p>
              </div>

              {/* How to Cite */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-neutral-900 dark:text-white">
                    Suggested Academic Citation
                  </h3>
                  <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                    Research &amp; Methods Attribution
                  </span>
                </div>

                {/* APA Block */}
                <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                      APA Style
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(apaCitation, 'apa')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white transition-colors"
                    >
                      {copiedKey === 'apa' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy APA
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-xs text-neutral-800 dark:text-neutral-200 leading-relaxed select-all">
                    {apaCitation}
                  </p>
                </div>

                {/* BibTeX Block */}
                <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                      BibTeX
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(bibtexCitation, 'bibtex')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white transition-colors"
                    >
                      {copiedKey === 'bibtex' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy BibTeX
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono text-neutral-700 dark:text-neutral-300 overflow-x-auto leading-relaxed select-all">
                    {bibtexCitation}
                  </pre>
                </div>
              </div>

              {/* Subtle Companion Lab Software Card — WingateLab */}
              <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 px-3.5 py-3 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-xs font-medium text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-[#F5A623] shrink-0" />
                      <span>Companion App · WingateLab</span>
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Looking for 30-second anaerobic Wingate sprint &amp; torque testing? Try our
                      companion offline-installable app for Wahoo KICKR Bike &amp; Monark ergometers.
                    </p>
                  </div>
                  {wingateUrl && !editingWingateUrl && (
                    <a
                      href={wingateUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => trackEvent('companion_app_click', { target: 'wingatelab' })}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-[11px] font-semibold text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-700 shrink-0 transition-colors"
                    >
                      <span>Open &amp; Install</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {wingateUrl && !editingWingateUrl ? (
                  <div className="flex items-center justify-between gap-2 text-[10.5px] text-neutral-500 dark:text-neutral-400">
                    <span>
                      Opens in a new tab — click Chrome/Edge&apos;s Install icon to keep both apps on
                      your lab PC.
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingWingateUrl(true)}
                      className="underline decoration-dotted hover:text-neutral-800 dark:hover:text-neutral-200 shrink-0"
                    >
                      Edit URL
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 pt-0.5">
                    <input
                      type="url"
                      value={wingateUrlDraft}
                      onChange={(e) => setWingateUrlDraft(e.target.value)}
                      placeholder="Paste WingateLab web URL (https://…)"
                      className="flex-1 min-w-0 px-2.5 py-1 text-[11px] rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white placeholder:text-neutral-400"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const saved = saveCompanionWingateUrl(wingateUrlDraft);
                        setWingateUrl(saved);
                        setWingateUrlDraft(saved);
                        setEditingWingateUrl(false);
                        onCompanionUrlChange?.(saved);
                      }}
                      className="px-2.5 py-1 rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-[11px] font-semibold shrink-0 hover:opacity-90"
                    >
                      Save Link
                    </button>
                    {editingWingateUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setWingateUrlDraft(wingateUrl);
                          setEditingWingateUrl(false);
                        }}
                        className="px-2 py-1 text-[11px] text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Privacy-First Academic Uptake Telemetry Toggle */}
              <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 px-3.5 py-3 flex items-center justify-between gap-4">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    Anonymous Usage Statistics
                  </div>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    Counts app installs, launches, completed trials, and exports to measure academic
                    uptake. No cookies, participant details, or test data ever leave this computer.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={analyticsEnabled}
                  aria-label="Toggle anonymous usage statistics"
                  onClick={() => {
                    const next = !analyticsEnabled;
                    setAnalyticsEnabled(next);
                    setAnalyticsEnabledState(next);
                  }}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                    analyticsEnabled
                      ? 'bg-[#9B1B2B] border-[#9B1B2B]'
                      : 'bg-neutral-300 dark:bg-neutral-700 border-neutral-300 dark:border-neutral-600'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                      analyticsEnabled ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-neutral-900 dark:text-white">
                  Customize Lab Header for Reports &amp; Athlete HUD
                </h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  Set how your laboratory appears on printed participant PDF reports, the Athlete
                  HUD, and exported CSV headers. Saved locally on this workstation.
                </p>
              </div>

              {/* Quick Presets */}
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateBranding(DEFAULT_LAB_BRANDING)}
                  className={`px-3 py-2 rounded-md border text-xs font-medium text-left transition-colors ${
                    branding.preset === 'neutral'
                      ? 'border-[#9B1B2B] dark:border-[#E64559] bg-[#9B1B2B]/8 text-neutral-900 dark:text-white'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:border-neutral-300 dark:hover:border-neutral-700'
                  }`}
                >
                  <div className="font-semibold">Neutral (Default)</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    ErgoLab TT only
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateBranding({
                      ...branding,
                      preset: 'custom',
                      showGuelphCrest: false,
                    })
                  }
                  className={`px-3 py-2 rounded-md border text-xs font-medium text-left transition-colors ${
                    branding.preset === 'custom'
                      ? 'border-[#9B1B2B] dark:border-[#E64559] bg-[#9B1B2B]/8 text-neutral-900 dark:text-white'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:border-neutral-300 dark:hover:border-neutral-700'
                  }`}
                >
                  <div className="font-semibold">Custom Lab</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Your lab letterhead
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateBranding(GUELPH_HPL_PRESET)}
                  className={`px-3 py-2 rounded-md border text-xs font-medium text-left transition-colors ${
                    branding.preset === 'guelph-hpl'
                      ? 'border-[#9B1B2B] dark:border-[#E64559] bg-[#9B1B2B]/8 text-neutral-900 dark:text-white'
                      : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:border-neutral-300 dark:hover:border-neutral-700'
                  }`}
                >
                  <div className="font-semibold">Guelph HPL</div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Origin lab + crest
                  </div>
                </button>
              </div>

              {/* Custom Inputs */}
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="lab-branding-name"
                    className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1"
                  >
                    Laboratory / Institution Name
                  </label>
                  <input
                    id="lab-branding-name"
                    type="text"
                    value={branding.labName}
                    placeholder="e.g., Exercise Physiology Laboratory · Department of Kinesiology"
                    onChange={(e) =>
                      onUpdateBranding({
                        ...branding,
                        preset: e.target.value.trim() ? 'custom' : 'neutral',
                        labName: e.target.value,
                        showGuelphCrest: false,
                      })
                    }
                    className="w-full px-3 py-2 text-xs rounded-md bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-[#9B1B2B] dark:focus:border-[#E64559]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="lab-branding-subtitle"
                    className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1"
                  >
                    Report Subtitle (Optional)
                  </label>
                  <input
                    id="lab-branding-subtitle"
                    type="text"
                    value={branding.labSubtitle}
                    placeholder="e.g., Cycling Time Trial & Pacing Performance Report"
                    onChange={(e) =>
                      onUpdateBranding({
                        ...branding,
                        preset:
                          e.target.value.trim() || branding.labName.trim()
                            ? branding.preset === 'guelph-hpl'
                              ? 'guelph-hpl'
                              : 'custom'
                            : 'neutral',
                        labSubtitle: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-xs rounded-md bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-none focus:border-[#9B1B2B] dark:focus:border-[#E64559]"
                  />
                </div>
              </div>

              {/* Live Letterhead Preview */}
              <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/50 p-3.5 space-y-2">
                <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                  Report Letterhead Preview
                </div>
                <div className="flex items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-3 min-w-0">
                    {branding.showGuelphCrest && (
                      <div className="bg-white rounded px-1.5 py-1 border border-neutral-200 dark:border-neutral-700 shrink-0">
                        <img
                          src="/assets/aistudio/HPL_Logo_847fa1d2.jpg"
                          alt={ORIGIN_LAB_FULL}
                          referrerPolicy="no-referrer"
                          className="h-7 w-auto object-contain block"
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-neutral-900 dark:text-white truncate">
                        {getDisplayLabTitle(branding)}
                      </div>
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                        {branding.labSubtitle.trim() || 'Time Trial Performance Report'}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="pt-2 mt-2 border-t border-neutral-200 dark:border-neutral-800 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                  Footer attribution: Generated with ErgoLab TT · Developed by Guelph HPL, University of Guelph
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 flex items-center justify-between gap-3">
          <a
            href="https://buymeacoffee.com/Burr"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200 transition-colors"
            title="buymeacoffee.com/Burr"
          >
            <Coffee className="w-3.5 h-3.5 opacity-75" />
            <span>Buy me a coffee</span>
          </a>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-xs font-semibold hover:opacity-90 transition-opacity"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
