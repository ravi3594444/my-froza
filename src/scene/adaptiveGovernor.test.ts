import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdaptiveQualityGovernor,
  ULTRA_DPR_CAP,
  ULTRA_EMERGENCY_FRAME_MS,
} from './adaptiveGovernor';

test('Ultra mode caps DPR at Math.min(devicePixelRatio, 1.75) and software GL at 1.0', () => {
  const govRetina = new AdaptiveQualityGovernor(false, 2.0);
  assert.equal(govRetina.getEffectivePixelRatio('ultra'), ULTRA_DPR_CAP);
  assert.equal(govRetina.getEffectivePixelRatio('high'), 1.0);

  const gov15 = new AdaptiveQualityGovernor(false, 1.5);
  assert.equal(gov15.getEffectivePixelRatio('ultra'), 1.5);

  const govSoft = new AdaptiveQualityGovernor(true, 2.0);
  assert.equal(govSoft.getEffectivePixelRatio('ultra'), 1.0);
  assert.equal(govSoft.shouldUseComposer('ultra'), false);
});

test('Explicit Ultra never silently disables EffectComposer at 32-45 FPS or brief spikes', () => {
  const gov = new AdaptiveQualityGovernor(false, 2.0);
  assert.equal(gov.shouldUseComposer('ultra'), true);

  // 10 seconds at 30 FPS (33.3ms/frame — above 28 FPS threshold) must NEVER downgrade Ultra
  for (let i = 0; i < 300; i++) {
    const changed = gov.recordFrame(33.3, 'ultra');
    assert.equal(changed, false);
  }
  assert.equal(gov.shouldUseComposer('ultra'), true);
  assert.equal(gov.getEffectivePixelRatio('ultra'), 1.75);

  // Brief 1.5s stutter at 20 FPS (50ms) must NOT trigger emergency downgrade (< 3.0s hold)
  for (let i = 0; i < 30; i++) {
    gov.recordFrame(50, 'ultra');
  }
  assert.equal(gov.shouldUseComposer('ultra'), true);
});

test('Explicit Ultra downgrades only after 3+ sustained seconds below 28 FPS and recovers cleanly', () => {
  const gov = new AdaptiveQualityGovernor(false, 2.0);
  let downgraded = false;

  // Feed 40ms frames (25 FPS < 28 FPS) for >3.0s (80 frames = 3.2s)
  for (let i = 0; i < 80; i++) {
    assert.ok(40 > ULTRA_EMERGENCY_FRAME_MS);
    if (gov.recordFrame(40, 'ultra')) {
      downgraded = true;
      break;
    }
  }
  assert.equal(downgraded, true);
  assert.equal(gov.isUltraEmergencyDowngraded(), true);
  assert.equal(gov.shouldUseComposer('ultra'), false);

  // Sustained smooth 16.6ms frames for >3.0s restores Ultra automatically
  let recovered = false;
  for (let i = 0; i < 200; i++) {
    if (gov.recordFrame(16.6, 'ultra')) {
      recovered = true;
      break;
    }
  }
  assert.equal(recovered, true);
  assert.equal(gov.isUltraEmergencyDowngraded(), false);
  assert.equal(gov.shouldUseComposer('ultra'), true);
});

test('Auto mode adapts tiers smoothly under load', () => {
  const gov = new AdaptiveQualityGovernor(false, 2.0);
  assert.equal(gov.getProfile().tier, 3);
  for (let i = 0; i < 40; i++) {
    gov.recordFrame(32, 'auto');
  }
  assert.ok(gov.getProfile().tier < 3, 'Expected Auto mode to step down under sustained 32ms frames');
});
