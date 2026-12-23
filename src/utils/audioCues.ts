/**
 * Offline Web Audio API Lab Cue Engine
 * Generates crisp, zero-dependency acoustic cues for Wingate administration
 * (3-2-1 spin-up countdown, load-drop GO chime, halfway pulse, final 5s countdown,
 * test completion triad, and torque verification cues).
 */

class LabAudioEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /** Call inside a user click gesture (Start Test / Unmute) so browsers unlock audio cleanly */
  public unlock(): void {
    this.ensureContext();
  }

  private playTone(
    freqHz: number,
    durationSec: number,
    delaySec = 0,
    gainPeak = 0.24,
    type: OscillatorType = 'sine'
  ): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    try {
      const start = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freqHz, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainPeak), start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      osc.stop(start + durationSec + 0.02);
    } catch {
      // Ignore if audio context cannot start
    }
  }

  /** Crisp laboratory countdown pip (used for spin-up 3-2-1 and sprint final 5-4-3-2-1) */
  public playCountdownBeep(urgent = false): void {
    this.playTone(urgent ? 1046.5 : 880, 0.11, 0, urgent ? 0.26 : 0.2, 'triangle');
  }

  /** Unmistakable ascending double-chime when Wingate load drops (SPIN-UP -> SPRINT GO!) */
  public playLoadDropGo(): void {
    this.playTone(880, 0.14, 0, 0.28, 'triangle');
    this.playTone(1318.5, 0.34, 0.11, 0.32, 'triangle');
  }

  /** Subtle dual-pulse cue at halfway mark (e.g. 15s remaining in 30s sprint) */
  public playHalfwayCue(): void {
    this.playTone(784, 0.1, 0, 0.2, 'sine');
    this.playTone(784, 0.12, 0.14, 0.2, 'sine');
  }

  /** Stage transition cue for warm-up / spin-up start / recovery */
  public playStageTransition(): void {
    this.playTone(659.25, 0.14, 0, 0.18, 'sine');
    this.playTone(987.77, 0.18, 0.12, 0.18, 'sine');
  }

  /** Resolving 3-note triad on test completion or sprint end */
  public playTestComplete(): void {
    this.playTone(523.25, 0.14, 0, 0.22, 'triangle');
    this.playTone(659.25, 0.14, 0.13, 0.22, 'triangle');
    this.playTone(783.99, 0.36, 0.26, 0.26, 'triangle');
  }

  /** Subtle confirmation chime when toggling audio on or completing torque calibration */
  public playConfirmationChime(): void {
    this.playTone(740, 0.09, 0, 0.16, 'sine');
    this.playTone(1108.73, 0.18, 0.09, 0.18, 'sine');
  }
}

export const labAudio = new LabAudioEngine();
