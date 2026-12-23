export type LabBrandingPreset = 'neutral' | 'guelph-hpl' | 'custom';

export interface LabBrandingConfig {
  preset: LabBrandingPreset;
  /** Displayed on printed participant reports, Athlete HUD, and CSV exports (blank defaults to "ErgoLab TT") */
  labName: string;
  /** Optional department or institution line on printed participant reports */
  labSubtitle: string;
  /** When enabled (e.g., on Guelph HPL lab PCs), renders the Guelph HPL crest on reports and Athlete HUD */
  showGuelphCrest: boolean;
}

const STORAGE_KEY = 'ergolab_tt_branding_v1';

export const SOFTWARE_NAME = 'ErgoLab TT';
export const SOFTWARE_VERSION = '2.4.0';
export const ORIGIN_LAB_FULL =
  'Human Performance & Health Research Laboratory, University of Guelph';
export const ORIGIN_LAB_SHORT = 'Guelph HPL';
export const SOFTWARE_ATTRIBUTION_LINE =
  `Generated with ErgoLab TT v${SOFTWARE_VERSION} · Designed by J. F. Burr · Human Performance & Health Research Laboratory, University of Guelph`;

export const DEFAULT_LAB_BRANDING: LabBrandingConfig = {
  preset: 'neutral',
  labName: '',
  labSubtitle: '',
  showGuelphCrest: false,
};

export const GUELPH_HPL_PRESET: LabBrandingConfig = {
  preset: 'guelph-hpl',
  labName: 'University of Guelph — Human Performance & Health Research Laboratory',
  labSubtitle: 'Guelph HPL · Cycling Time Trial & Performance Lab',
  showGuelphCrest: true,
};

export function loadLabBranding(): LabBrandingConfig {
  if (typeof window === 'undefined') return DEFAULT_LAB_BRANDING;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LAB_BRANDING;
    const parsed = JSON.parse(raw) as Partial<LabBrandingConfig>;
    return {
      preset:
        parsed.preset === 'guelph-hpl' || parsed.preset === 'custom'
          ? parsed.preset
          : 'neutral',
      labName: typeof parsed.labName === 'string' ? parsed.labName : '',
      labSubtitle: typeof parsed.labSubtitle === 'string' ? parsed.labSubtitle : '',
      showGuelphCrest: Boolean(parsed.showGuelphCrest),
    };
  } catch {
    return DEFAULT_LAB_BRANDING;
  }
}

export function saveLabBranding(config: LabBrandingConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function getDisplayLabTitle(config: LabBrandingConfig): string {
  const trimmed = config.labName.trim();
  return trimmed.length > 0 ? trimmed : SOFTWARE_NAME;
}

export function getApaCitation(): string {
  const year = new Date().getFullYear();
  return `Burr, J. F., & Human Performance & Health Research Laboratory, University of Guelph. (${year}). ErgoLab TT: Offline cycling time-trial ergometer and 3D telemetry suite (Version ${SOFTWARE_VERSION}) [Computer software]. University of Guelph.`;
}

export function getBibtexCitation(): string {
  const year = new Date().getFullYear();
  return `@software{burr_ergolab_tt_${year},
  author       = {Burr, Jamie F. and {Human Performance \\& Health Research Laboratory, University of Guelph}},
  title        = {{ErgoLab TT}: Offline Cycling Time-Trial Ergometer and 3D Telemetry Suite},
  version      = {${SOFTWARE_VERSION}},
  year         = {${year}},
  institution  = {University of Guelph},
  note         = {Browser-based Web Bluetooth FTMS and Serial cycling time-trial ergometer control, 3D HUD, and pacing analysis software}
}`;
}

const COMPANION_WINGATE_URL_KEY = 'ergolab_tt_companion_wingate_url_v1';

/** Default URL for the companion WingateLab app (can be set globally here or customized locally in About) */
export const DEFAULT_WINGATE_LAB_URL = 'https://ergolab-wingate.ai.studio/';

export function sanitizeCompanionUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    if (
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))
    ) {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function loadCompanionWingateUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_WINGATE_LAB_URL;
  try {
    const stored = window.localStorage.getItem(COMPANION_WINGATE_URL_KEY);
    if (stored) {
      const clean = sanitizeCompanionUrl(stored);
      if (clean) return clean;
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_WINGATE_LAB_URL;
}

export function saveCompanionWingateUrl(raw: string): string {
  const clean = sanitizeCompanionUrl(raw);
  if (typeof window !== 'undefined') {
    try {
      if (clean) {
        window.localStorage.setItem(COMPANION_WINGATE_URL_KEY, clean);
      } else {
        window.localStorage.removeItem(COMPANION_WINGATE_URL_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
  return clean;
}

