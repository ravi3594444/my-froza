import { GraphicsQuality } from '../game/types';

export type QualityTier = 0 | 1 | 2 | 3;

export interface QualityProfile {
  tier: QualityTier;
  label: 'performance' | 'balanced' | 'high' | 'ultra';
  pixelRatioCap: number;
  bloomEnabled: boolean;
  csmCascades: number;
  shadowUpdateStride: number;
}

export const ULTRA_DPR_CAP = 1.75;
export const ULTRA_EMERGENCY_FPS_THRESHOLD = 28;
export const ULTRA_EMERGENCY_FRAME_MS = 1000 / ULTRA_EMERGENCY_FPS_THRESHOLD; // ~35.714ms
export const ULTRA_EMERGENCY_HOLD_SEC = 3.0;
export const ULTRA_RECOVERY_FRAME_MS = 24.0; // >41.6 FPS sustained to restore Ultra
export const ULTRA_RECOVERY_HOLD_SEC = 3.0;

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  0: {
    tier: 0,
    label: 'performance',
    pixelRatioCap: 0.85,
    bloomEnabled: false,
    csmCascades: 0,
    shadowUpdateStride: 2,
  },
  1: {
    tier: 1,
    label: 'balanced',
    pixelRatioCap: 1.0,
    bloomEnabled: true,
    csmCascades: 2,
    shadowUpdateStride: 2,
  },
  2: {
    tier: 2,
    label: 'high',
    pixelRatioCap: 1.35,
    bloomEnabled: true,
    csmCascades: 3,
    shadowUpdateStride: 1,
  },
  3: {
    tier: 3,
    label: 'ultra',
    pixelRatioCap: ULTRA_DPR_CAP,
    bloomEnabled: true,
    csmCascades: 3,
    shadowUpdateStride: 1,
  },
};

/**
 * Dynamic Frame-Pacing & Adaptive Quality Governor.
 * - In `'auto'` mode: scales smoothly across tiers 0..3 with hysteresis cooldowns.
 * - In explicit `'ultra'` mode: NEVER silently disables EffectComposer or drops resolution
 *   unless sustained FPS stays below 28 FPS (>35.71ms/frame) for 3.0+ consecutive seconds.
 * - In `'high'` mode: fixed crisp 1.0 DPR single-pass hardware MSAA without adaptive churn.
 */
export class AdaptiveQualityGovernor {
  private tier: QualityTier;
  private ewmaMs = 16.6;
  private cooldownSec = 0;
  private ultraLowFpsSec = 0;
  private ultraRecoverySec = 0;
  private ultraEmergencyDowngraded = false;
  private readonly isSoftwareGl: boolean;
  private readonly devicePixelRatio: number;

  constructor(isSoftwareGl: boolean, devicePixelRatio = 1) {
    this.isSoftwareGl = isSoftwareGl;
    this.devicePixelRatio = Math.max(1, Math.min(2.5, devicePixelRatio));
    this.tier = isSoftwareGl ? 0 : 3;
  }

  public getProfile(): QualityProfile {
    return QUALITY_PROFILES[this.tier];
  }

  public isUltraEmergencyDowngraded(): boolean {
    return this.ultraEmergencyDowngraded;
  }

  public resetEmergencyState(): void {
    this.ultraLowFpsSec = 0;
    this.ultraRecoverySec = 0;
    this.ultraEmergencyDowngraded = false;
    if (!this.isSoftwareGl) {
      this.tier = 3;
      this.ewmaMs = 16.6;
      this.cooldownSec = 0;
    }
  }

  public getEffectivePixelRatio(quality: GraphicsQuality = 'ultra'): number {
    if (this.isSoftwareGl) return 1;
    if (quality === 'high') {
      return Math.min(this.devicePixelRatio, 1.0);
    }
    if (quality === 'ultra') {
      const cap = this.ultraEmergencyDowngraded ? 1.15 : ULTRA_DPR_CAP;
      return Math.min(this.devicePixelRatio, cap);
    }
    // 'auto' mode follows adaptive tier cap up to 1.75
    return Math.min(this.devicePixelRatio, QUALITY_PROFILES[this.tier].pixelRatioCap);
  }

  public shouldUseComposer(quality: GraphicsQuality): boolean {
    if (this.isSoftwareGl) return false;
    if (quality === 'high') return false;
    if (quality === 'ultra') {
      return !this.ultraEmergencyDowngraded;
    }
    // 'auto' mode uses EffectComposer on tiers 2 & 3
    return this.tier >= 2 && QUALITY_PROFILES[this.tier].bloomEnabled;
  }

  public getShadowUpdateStride(quality: GraphicsQuality): number {
    if (this.isSoftwareGl) return 2;
    if (quality === 'high') return 2;
    if (quality === 'ultra') {
      return this.ultraEmergencyDowngraded ? 2 : 1;
    }
    return QUALITY_PROFILES[this.tier].shadowUpdateStride;
  }

  public getEwmaMs(): number {
    return this.ewmaMs;
  }

  /**
   * Feeds a raw frame duration (ms) and returns true when effective rendering quality changed.
   */
  public recordFrame(frameMs: number, quality: GraphicsQuality = 'auto'): boolean {
    if (this.isSoftwareGl) return false;
    const clampedMs = Math.max(4, Math.min(120, frameMs));
    const dtSec = clampedMs / 1000;
    this.ewmaMs = this.ewmaMs * 0.9 + clampedMs * 0.1;

    if (quality === 'high') {
      this.ultraLowFpsSec = 0;
      this.ultraRecoverySec = 0;
      return false;
    }

    if (quality === 'ultra') {
      // Explicit Ultra protection: only emergency-downgrade if <28 FPS sustained for 3.0+ seconds
      if (!this.ultraEmergencyDowngraded) {
        if (clampedMs > ULTRA_EMERGENCY_FRAME_MS) {
          this.ultraLowFpsSec += dtSec;
          if (this.ultraLowFpsSec >= ULTRA_EMERGENCY_HOLD_SEC) {
            this.ultraEmergencyDowngraded = true;
            this.ultraLowFpsSec = 0;
            this.ultraRecoverySec = 0;
            return true;
          }
        } else {
          // Decay timer smoothly when frames return above 28 FPS so brief hitches never trigger downgrade
          this.ultraLowFpsSec = Math.max(0, this.ultraLowFpsSec - dtSec * 1.5);
        }
      } else {
        if (clampedMs < ULTRA_RECOVERY_FRAME_MS) {
          this.ultraRecoverySec += dtSec;
          if (this.ultraRecoverySec >= ULTRA_RECOVERY_HOLD_SEC) {
            this.ultraEmergencyDowngraded = false;
            this.ultraRecoverySec = 0;
            return true;
          }
        } else {
          this.ultraRecoverySec = Math.max(0, this.ultraRecoverySec - dtSec);
        }
      }
      return false;
    }

    // 'auto' mode: standard EWMA hysteresis governor across tiers 0..3
    this.cooldownSec = Math.max(0, this.cooldownSec - dtSec);
    if (this.cooldownSec > 0) return false;

    if (this.ewmaMs > 24.0 && this.tier > 0) {
      this.tier = (this.tier - 1) as QualityTier;
      this.cooldownSec = 3.0;
      return true;
    }

    if (this.ewmaMs < 14.0 && this.tier < 3) {
      this.tier = (this.tier + 1) as QualityTier;
      this.cooldownSec = 5.0;
      return true;
    }

    return false;
  }
}
