import React, { useEffect, useState } from 'react';
import { BookOpen, Printer, X } from 'lucide-react';
import {
  SOFTWARE_ATTRIBUTION_LINE,
  getDisplayLabTitle,
  type LabBrandingConfig,
} from '../utils/labBranding';

interface LabGuideModalProps {
  open: boolean;
  onClose: () => void;
  labBranding: LabBrandingConfig;
}

const GUIDE_SECTIONS = [
  { id: 'sop-hardware', num: '01', title: 'Hardware & Bike Tilt' },
  { id: 'sop-setup', num: '02', title: 'Roster, Courses & Protocols' },
  { id: 'sop-execution', num: '03', title: 'Shifting & Event Markers' },
  { id: 'sop-hud', num: '04', title: '3D Rider HUD & 2nd Monitor' },
  { id: 'sop-blinding', num: '05', title: 'HUD Blinding & Ghost Pacer' },
  { id: 'sop-analysis', num: '06', title: 'Analysis, Pre/Post & Offline' },
] as const;

export const LabGuideModal: React.FC<LabGuideModalProps> = ({
  open,
  onClose,
  labBranding,
}) => {
  const [activeSection, setActiveSection] = useState<string>(GUIDE_SECTIONS[0].id);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.classList.remove('printing-sop');
    };
  }, [open, onClose]);

  if (!open) return null;

  const handlePrintSop = () => {
    document.body.classList.add('printing-sop');
    const cleanup = () => {
      document.body.classList.remove('printing-sop');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    // Safety fallback if afterprint doesn't fire in embedded preview
    window.setTimeout(cleanup, 1500);
  };

  const scrollToSection = (id: string) => {
    setActiveSection(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div
      className="sop-print-backdrop fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/70 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ErgoLab TT Operator Guide and Quick-Start SOP"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sop-print-card w-full max-w-4xl max-h-[90vh] rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden flex flex-col">
        {/* Top Modal Header (screen) */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3 no-print shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-4 h-4 text-[#9B1B2B] dark:text-[#E64559] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-white truncate">
                ErgoLab TT — Operator Guide &amp; Lab SOP
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                Hardware pairing, course &amp; protocol setup, event markers, 3D HUD blinding, and matched pacing analysis
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handlePrintSop}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Quick-Start SOP
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close operator guide"
              className="p-1.5 rounded-md text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Print-Only SOP Letterhead */}
        <div className="print-only pb-3 mb-4 border-b border-neutral-300">
          <div className="flex items-baseline justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-neutral-700">
                {getDisplayLabTitle(labBranding)}
              </div>
              <h1 className="text-lg font-bold text-neutral-900 mt-0.5">
                ErgoLab TT — Bench Quick-Start &amp; Standard Operating Procedure
              </h1>
            </div>
            <div className="text-[10px] font-mono text-neutral-500">
              Printed {new Date().toLocaleDateString()}
            </div>
          </div>
        </div>

        {/* 2-Column Body: Left Quick-Jump Sidebar + Right SOP Content */}
        <div className="sop-print-grid grid grid-cols-1 md:grid-cols-[215px_1fr] flex-1 min-h-0 overflow-hidden">
          {/* Left Quick-Jump Index (screen only) */}
          <aside className="no-print border-b md:border-b-0 md:border-r border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101014] p-4 flex flex-col justify-between gap-5 overflow-y-auto">
            <nav aria-label="Guide sections" className="space-y-1">
              <div className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500 px-2 pb-1.5">
                Contents
              </div>
              {GUIDE_SECTIONS.map((sec) => {
                const isActive = activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => scrollToSection(sec.id)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-md text-xs transition-colors flex items-center gap-2 ${
                      isActive
                        ? 'bg-white dark:bg-[#1A1A21] text-neutral-900 dark:text-white font-semibold border border-neutral-200 dark:border-neutral-800'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200 hover:bg-neutral-200/40 dark:hover:bg-neutral-800/40 border border-transparent'
                    }`}
                  >
                    <span className="font-mono text-[10.5px] text-neutral-400 dark:text-neutral-500 tabular-nums">
                      {sec.num}
                    </span>
                    <span className="truncate">{sec.title}</span>
                  </button>
                );
              })}
            </nav>

            {/* Keyboard Shortcuts Quick Reference */}
            <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
              <div className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                Lab Shortcuts
              </div>
              <dl className="space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                    ↑ / ↓
                  </dt>
                  <dd className="text-neutral-500 dark:text-neutral-400">Shift Virtual Gears</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                    Space
                  </dt>
                  <dd className="text-neutral-500 dark:text-neutral-400">Start / Skip Phase</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                    E
                  </dt>
                  <dd className="text-neutral-500 dark:text-neutral-400">Drop Event Marker</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                    F
                  </dt>
                  <dd className="text-neutral-500 dark:text-neutral-400">3D Athlete HUD</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                    C / V
                  </dt>
                  <dd className="text-neutral-500 dark:text-neutral-400">Camera / 3D World</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                    M
                  </dt>
                  <dd className="text-neutral-500 dark:text-neutral-400">Mute Audio Cues</dd>
                </div>
              </dl>
            </div>
          </aside>

          {/* Right Scrollable Guide Content */}
          <div className="sop-print-body overflow-y-auto p-5 sm:p-6 space-y-6 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
            {/* Section 01 */}
            <section id="sop-hardware" className="space-y-2.5 print-avoid-break scroll-mt-4">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-baseline gap-2">
                <span className="font-mono text-xs text-[#9B1B2B] dark:text-[#E64559]">01.</span>
                Hardware Pairing, Simulation Mode &amp; Bike Tilt
              </h3>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">Browser Requirement:</strong>{' '}
                  Run ErgoLab TT in desktop <strong>Google Chrome</strong> or{' '}
                  <strong>Microsoft Edge</strong> (required for Web Bluetooth FTMS and Web Serial
                  ergometer control).
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Pairing Ergometer &amp; Heart Rate:
                  </strong>{' '}
                  Click <strong>Connect Bike</strong> in the top header to pair a{' '}
                  <strong>Bluetooth Smart Bike / FTMS Trainer</strong> (0x1826 / 0x1818), a{' '}
                  <strong>Lode Excalibur/Corival</strong> or <strong>RacerMate Velotron</strong>{' '}
                  over USB-Serial, or the built-in <strong>Bench Simulator</strong> for staff
                  rehearsal. Click <strong>Connect HR</strong> beside it to pair a BLE heart rate
                  strap (Polar H10, Wahoo TICKR, Garmin HRM). If a Bluetooth trainer does not appear
                  in the standard picker, use <em>Scan All BLE Devices</em> inside the pairing card.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Road Simulation &amp; Physical Grade Tilt (Wahoo KICKR Bike):
                  </strong>{' '}
                  During the Time Trial stage, ErgoLab TT commands FTMS{' '}
                  <span className="font-mono">0x11</span> Indoor Bike Simulation parameters (live
                  road gradient, rolling resistance, and aerodynamic drag). On a{' '}
                  <strong>Wahoo KICKR Bike</strong>, make sure the physical{' '}
                  <strong>Tilt Lock</strong> button on the side of the display is{' '}
                  <strong>unlocked</strong> so the frame automatically pitches up and down across
                  Rolling Hills and Mountain Climb courses (within &minus;15% to +20%).
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Supported Trainers &amp; Optional QC:
                  </strong>{' '}
                  Lab-tested on Wahoo KICKR Bike and compatible with standard FTMS smart trainers
                  (Zwift Ride / KICKR Core, Tacx NEO / Flux, Elite Direto / Justo / Suito, Wattbike,
                  Stages SB20, Saris H3). For periodic lab quality assurance, open{' '}
                  <strong>Verify Torque</strong> in the hardware dialog to cross-check ergometer
                  wattage against calibrated Bluetooth power pedals.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Study Firmware Stability &amp; Golden Self-Test:
                  </strong>{' '}
                  ErgoLab TT automatically reads BLE Device Information (<span className="font-mono">0x180A</span>)
                  firmware &amp; hardware revisions and stamps them into every trial&apos;s QC
                  record and CSV. For longitudinal studies, keep smart trainers{' '}
                  <strong>off Wi-Fi</strong> to prevent silent automatic firmware updates mid-study,
                  keep the ErgoLab TT window focused during recording, and run the{' '}
                  <strong>Golden Reference Self-Test</strong> (in{' '}
                  <em>Hardware → Protocol &amp; Load Calibration</em>) before each testing block.
                </li>
              </ul>
            </section>

            <hr className="border-neutral-200 dark:border-neutral-800" />

            {/* Section 02 */}
            <section id="sop-setup" className="space-y-2.5 print-avoid-break scroll-mt-4">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-baseline gap-2">
                <span className="font-mono text-xs text-[#9B1B2B] dark:text-[#E64559]">02.</span>
                Athlete Roster, Courses &amp; Saved Lab Protocols
              </h3>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Mandatory Pre-Trial Inputs, Bike Fit, Roster &amp; Pre&ndash;Post Match:
                  </strong>{' '}
                  Before starting any trial, <strong>Athlete Name or Subject ID</strong>,{' '}
                  <strong>Mass</strong> (kg or lbs), and <strong>Height</strong> (cm or in) must be
                  entered. Optionally tag the <strong>Visit / Study Condition</strong> (e.g.,{' '}
                  <em>Pre</em>, <em>Post</em>, <em>Control</em>, <em>Intervention</em>) and log{' '}
                  <strong>Bike Fit</strong> geometry (saddle height, fore-aft, handlebar height &amp;
                  reach) under <em>Bike Fit &amp; Meta</em>. Click <strong>New</strong> between
                  participants, <strong>Save</strong> to store athletes in the Roster, or choose a
                  prior visit under <strong>Pre&ndash;Post Match</strong> to carry over Weight,
                  Height, Bike Fit, Protocol, and HUD Blinding settings automatically.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Time Trial Targets:
                  </strong>{' '}
                  Choose a built-in preset (e.g., <em>4 km Pursuit</em>, <em>10 km Road</em>,{' '}
                  <em>20 km Rolling</em>, <em>20 min FTP</em>, <em>250 kJ Work</em>) or configure a
                  custom target by <strong>Distance (km)</strong>, <strong>Time (min)</strong>, or{' '}
                  <strong>Mechanical Work (kJ)</strong>.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Course Terrain &amp; Rolling Undulations:
                  </strong>{' '}
                  Select <strong>Flat TT Course</strong>, <strong>Rolling Hills</strong>, or{' '}
                  <strong>Mountain Climb</strong> and tune Base Grade (%) and Aero CdA. On Rolling
                  Hills, use the <strong>Rolling Undulations</strong> slider (0.3&times; to
                  3.0&times;) to add more or fewer climbs while previewing the live course sparkline.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Customizable Warm-Up, Cool-Down &amp; Saved Protocols:
                  </strong>{' '}
                  Toggle <strong>Warm-Up Block</strong> and <strong>Cool-Down Block</strong> and set
                  exact duration (sec) and ERG wattage (W) for each. Click{' '}
                  <strong>Save Protocol</strong> at the top of the Time Trial Setup card to save the
                  complete configuration as a reusable one-click lab preset.
                </li>
              </ul>
            </section>

            <hr className="border-neutral-200 dark:border-neutral-800" />

            {/* Section 03 */}
            <section id="sop-execution" className="space-y-2.5 print-avoid-break scroll-mt-4">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-baseline gap-2">
                <span className="font-mono text-xs text-[#9B1B2B] dark:text-[#E64559]">03.</span>
                Running Trials, Virtual Shifting &amp; Researcher Event Markers
              </h3>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Pre-Flight Check, 5s Rolling Start &amp; Controls:
                  </strong>{' '}
                  Review the compact <strong>Pre-Flight Readiness</strong> bar above the progress
                  bar to confirm participant fields, paired trainer (vs. Simulator), active HUD
                  blinding mode, and latest QC check before clicking <strong>Start Time Trial</strong>{' '}
                  (or <span className="font-mono">Space</span>). With{' '}
                  <strong>5s Rolling Start Countdown</strong> enabled, a 5&ndash;4&ndash;3&ndash;2&ndash;1
                  GO sequence lets the athlete spin up smoothly before <span className="font-mono">t = 0</span>.
                  Press <strong>Skip Phase</strong> (or <span className="font-mono">Space</span>) to
                  advance early; all trials auto-save locally at 100%.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    22-Speed Virtual Drivetrain:
                  </strong>{' '}
                  On smart bikes with native handlebar shifters (such as the Wahoo KICKR Bike),
                  athletes can shift normally on the bike. You can also shift via the on-screen
                  cassette or <span className="font-mono">↑ / ↓</span> keys; every software shift is
                  timestamped with power, cadence, speed, distance, and grade.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Live Researcher Event Markers (Hidden from Athlete HUD):
                  </strong>{' '}
                  During any active trial, use the <strong>Researcher Event Markers</strong> bar
                  above the telemetry chart—or press <span className="font-mono">E</span>—to drop
                  timestamped tags for <strong>RPE</strong>, <strong>Lactate</strong>,{' '}
                  <strong>Verbal Cue</strong>, or <strong>Tech / Note</strong>. You can type a value
                  before clicking or fill it in inline afterward (for example, tagging{' '}
                  <em>Lactate</em> at blood draw and entering the mmol/L value once the analyzer
                  finishes). Markers appear on the Researcher chart, in Analysis, and in exported
                  CSVs, and are <strong>never shown</strong> on the Athlete 3D HUD.
                </li>
              </ol>
            </section>

            <hr className="border-neutral-200 dark:border-neutral-800" />

            {/* Section 04 */}
            <section id="sop-hud" className="space-y-2.5 print-avoid-break scroll-mt-4">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-baseline gap-2">
                <span className="font-mono text-xs text-[#9B1B2B] dark:text-[#E64559]">04.</span>
                3D Rider HUD &amp; Dual-Monitor Lab Display
              </h3>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Single-Screen Full-Screen HUD:
                  </strong>{' '}
                  Click <strong>3D Athlete HUD</strong> in the header (or press{' '}
                  <span className="font-mono">F</span>) to open the 3D riding scene. Press{' '}
                  <span className="font-mono">C</span> to cycle camera views (clean First-Person
                  Road POV, Chase, and Broadcast) and <span className="font-mono">V</span> to switch
                  between Alpine Pass, Coastal Highway, and Sunset Loop. Screen Wake Lock engages
                  automatically while running.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Automatic Two-Monitor Setup:
                  </strong>{' '}
                  Click <strong>2nd Monitor Display</strong> in the top toolbar to keep the{' '}
                  <strong>Researcher Console</strong> on your control monitor while launching the{' '}
                  <strong>Athlete 3D HUD</strong> directly onto the athlete&apos;s monitor. On the
                  first click in Chrome or Edge, allow multi-screen window placement so placement
                  happens automatically. Use <strong>Swap</strong> in the toolbar if you want to
                  reverse which screen shows which view, or press{' '}
                  <span className="font-mono">F</span> inside the athlete window for borderless
                  fullscreen.
                </li>
              </ul>
            </section>

            <hr className="border-neutral-200 dark:border-neutral-800" />

            {/* Section 05 */}
            <section id="sop-blinding" className="space-y-2.5 print-avoid-break scroll-mt-4">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-baseline gap-2">
                <span className="font-mono text-xs text-[#9B1B2B] dark:text-[#E64559]">05.</span>
                HUD Blinding, Elevation Profile &amp; Ghost Pacer
              </h3>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Granular Feedback Blinding:
                  </strong>{' '}
                  Use the <strong>Athlete HUD Display</strong> checkboxes on the Console to show or
                  hide any individual metric (Speed, Power, Cadence, Heart Rate, Gear,
                  Distance/Time, Work, Progress %, Elevation Profile on non-flat courses, or Ghost
                  Comparison) in real time—or pick a quick preset (<em>Full</em>,{' '}
                  <em>Blind Power</em>, or <em>Minimal</em>) for blinded pacing studies.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Milestone Pop-Ups &amp; Audio Chimes:
                  </strong>{' '}
                  Optionally enable percentage callouts (25%, 50%, 75%, 90%, 95%) and remaining
                  distance/time/work alerts (e.g., <em>1 km TO GO</em>) with optional audio chimes.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Past Performance / Configurable 3D Ghost Rider:
                  </strong>{' '}
                  Set <strong>Past Performance / Ghost Pacer</strong> to <em>Ghost Pacer</em> to
                  define a pacer by <strong>Watts</strong>, <strong>W/kg</strong>, or{' '}
                  <strong>Target Finish Time</strong> with selectable pacing strategies (
                  <em>Even</em>, <em>Gradient-Aware</em>, <em>Negative/Positive Split</em>,{' '}
                  <em>End Spurt</em>, or <em>Variable Effort High-NP</em>)—or select{' '}
                  <em>Past Trial</em> to race directly against any archived session with live delta
                  and translucent 3D Ghost Rider.
                </li>
              </ul>
            </section>

            <hr className="border-neutral-200 dark:border-neutral-800" />

            {/* Section 06 */}
            <section id="sop-analysis" className="space-y-2.5 print-avoid-break scroll-mt-4">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-white flex items-baseline gap-2">
                <span className="font-mono text-xs text-[#9B1B2B] dark:text-[#E64559]">06.</span>
                Analysis, Matched Pre/Post Pacing &amp; Offline Backups
              </h3>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Single-Session Analysis:
                  </strong>{' '}
                  The <strong>Analysis</strong> tab reports Finish Time, Distance, Total Work
                  (kJ &amp; kJ/kg), Mean Power (W &amp; W/kg), Normalized Power (NP), Variability
                  Index (VI), 5s Peak Power, Speed, Cadence, Heart Rate, 10% decile pacing splits,
                  Event Marker Log, and Gear Shift Log, with post-trial Borg RPE, Lactate, and Lab
                  Notes fields.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    Matched Pacing Comparison (Pre vs. Post):
                  </strong>{' '}
                  Switch to <strong>Matched Pacing Comparison</strong> at the top of the Analysis
                  tab to select any two archived tests (e.g., Pre vs. Post training intervention).
                  ErgoLab TT aligns both trials by % completion (0&ndash;100%) in absolute watts and
                  normalized % of mean power so you can quantify both performance gains and whether
                  the athlete&apos;s blinded pacing shape changed.
                </li>
                <li>
                  <strong className="text-neutral-900 dark:text-neutral-100">
                    QC Audit Stamps, ID-Only Ethics Mode, RPE Scales &amp; Lab Folder Auto-Save:
                  </strong>{' '}
                  Every completed trial stamps the ErgoLab TT version, BLE firmware, packet
                  freshness % (new vs. repeated samples), tab focus continuity, Ghost Pacer
                  condition, RPE scale (<strong>Borg 6&ndash;20</strong> or{' '}
                  <strong>CR10 0&ndash;10</strong>), HUD blinding, Bike Fit, and Torque/Pedal QC
                  into reports and CSV exports. On shared lab PCs, enable{' '}
                  <strong>ID-Only Mode (No Identifiers)</strong> on the Athlete Profile card to suppress
                  personal names, and click <strong>Auto-Save Folder</strong> to automatically write
                  CSV &amp; JSON files to a local research directory after every trial.
                </li>
              </ul>
            </section>

            {/* Print-Only Attribution Footer */}
            <div className="print-only pt-3 mt-4 border-t border-neutral-300 text-[10px] font-mono text-neutral-600 flex items-center justify-between">
              <span>{SOFTWARE_ATTRIBUTION_LINE}</span>
              <span>Shortcuts: ↑/↓ Gear · Space Start/Skip · E Marker · F HUD · M Mute</span>
            </div>
          </div>
        </div>

        {/* Bottom Modal Footer (screen only) */}
        <div className="no-print px-5 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
            Tip: Click “Print Quick-Start SOP” to print a bench reference sheet for your lab.
          </span>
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
