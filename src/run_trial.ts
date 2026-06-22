import {
  TrialBuilder,
  set_trial_context,
  type StimBank,
  type TaskSettings,
  type TrialSnapshot
} from "psyflow-web";

import {
  buildTrialPlan,
  computeContinuationMetrics,
  computeSyncMetrics,
  type TappingPlan
} from "./utils";

type TappingSettings = TaskSettings &
  Record<string, unknown> & {
    ready_duration_s?: number;
    break_duration_s?: number;
    iti_duration_s?: number;
  };

type RunTrialOptions = {
  settings: TappingSettings;
  stimBank: StimBank;
  blockIdx: number;
  blockSeed?: number;
  blockRole: "practice" | "test";
  blockTrialOffset: number;
  blockTrialCount: number;
};

function numberSetting(settings: TappingSettings, key: string, fallback: number): number {
  const parsed = Number(settings[key]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function beatLabel(prefix: string, index: number): string {
  return `${prefix}_beat_${String(index + 1).padStart(2, "0")}`;
}

function collectTapTimes(snapshot: TrialSnapshot, prefix: string, beatTimes: number[]): number[] {
  const taps: number[] = [];
  for (let index = 0; index < beatTimes.length; index += 1) {
    const unit = snapshot.units[beatLabel(prefix, index)];
    if (!unit) {
      continue;
    }
    const responseTimes = Array.isArray(unit.response_times) ? unit.response_times : [];
    if (responseTimes.length > 0) {
      for (const value of responseTimes) {
        const rt = typeof value === "number" && Number.isFinite(value) ? value : null;
        if (rt != null) {
          taps.push(Number((beatTimes[index] + rt).toFixed(6)));
        }
      }
      continue;
    }
    const rt = unit.hit === true && typeof unit.rt === "number" && Number.isFinite(unit.rt) ? unit.rt : null;
    if (rt != null) {
      taps.push(Number((beatTimes[index] + rt).toFixed(6)));
    }
  }
  return taps;
}

function addReadyStage(
  trial: TrialBuilder,
  stimBank: StimBank,
  plan: TappingPlan,
  blockId: string,
  blockIdx: number,
  blockRole: string,
  duration: number
): void {
  const phase = plan.is_practice ? "practice_ready" : "test_ready";
  const textId = plan.is_practice ? "practice_ready_text" : "test_ready_text";
  const unit = trial.unit(phase).addStim(stimBank.get(textId));
  set_trial_context(unit, {
    trial_id: trial.trial_id,
    phase,
    deadline_s: duration,
    valid_keys: [plan.start_key],
    block_id: blockId,
    condition_id: plan.condition_id,
    task_factors: {
      phase_kind: "ready",
      condition_id: plan.condition_id,
      block_role: blockRole,
      trial_kind: plan.trial_kind,
      tempo_ms: plan.tempo_ms,
      tap_key: plan.tap_key,
      start_key: plan.start_key,
      trial_seed: plan.trial_seed,
      is_practice: plan.is_practice,
      phase_duration_s: duration,
      block_idx: blockIdx
    },
    stim_id: textId
  });
  unit.captureResponse({
    keys: [plan.start_key],
    duration,
    correct_keys: [plan.start_key],
    terminate_on_response: true
  });
}

function addTappingBeats(options: {
  trial: TrialBuilder;
  stimBank: StimBank;
  plan: TappingPlan;
  blockId: string;
  blockIdx: number;
  phasePrefix: string;
  phaseKind: "sync_tapping" | "continuation_tapping";
  beatTimes: number[];
  includeTone: boolean;
}): void {
  const tempoS = options.plan.tempo_s;
  for (let index = 0; index < options.beatTimes.length; index += 1) {
    const unitLabel = beatLabel(options.phasePrefix, index);
    const unit = options.trial.unit(unitLabel).addStim(options.stimBank.get("fixation"));
    if (options.includeTone) {
      unit.addStim(options.stimBank.get("metronome_tone"));
    }
    set_trial_context(unit, {
      trial_id: options.trial.trial_id,
      phase: options.phasePrefix,
      deadline_s: tempoS,
      valid_keys: [options.plan.tap_key],
      block_id: options.blockId,
      condition_id: options.plan.condition_id,
      task_factors: {
        phase_kind: options.phaseKind,
        phase_name: options.phasePrefix,
        condition_id: options.plan.condition_id,
        block_role: options.plan.block_role,
        trial_kind: options.plan.trial_kind,
        tempo_ms: options.plan.tempo_ms,
        tempo_s_nominal: options.plan.tempo_s,
        tempo_s_runtime: options.plan.tempo_s,
        sync_beats: options.plan.sync_beats,
        continuation_beats: options.plan.continuation_beats,
        phase_duration_s: options.beatTimes.length * tempoS,
        beat_index: index,
        beat_time_s: options.beatTimes[index],
        is_practice: options.plan.is_practice,
        trial_seed: options.plan.trial_seed,
        tap_key: options.plan.tap_key,
        start_key: options.plan.start_key,
        tone_frequency_hz: options.plan.tone_frequency_hz,
        tone_duration_s: options.plan.tone_duration_s,
        block_idx: options.blockIdx
      },
      stim_id: options.includeTone ? "fixation+metronome_tone" : "fixation"
    });
    unit.captureResponse({
      keys: [options.plan.tap_key],
      duration: tempoS,
      correct_keys: [options.plan.tap_key],
      terminate_on_response: false,
      count_responses: true
    });
  }
}

export function runTrial(
  trial: TrialBuilder,
  condition: string,
  options: RunTrialOptions
): TrialBuilder {
  const plan = buildTrialPlan({
    condition,
    blockIdx: options.blockIdx,
    trialIndex: trial.trial_index,
    overallSeed: Number(options.blockSeed ?? options.settings.overall_seed ?? 42044),
    settings: options.settings
  });
  const blockIdx = Number.isFinite(options.blockIdx) ? options.blockIdx : 0;
  const blockId = trial.block_id ?? `block_${String(blockIdx).padStart(2, "0")}_${options.blockRole}`;
  const readyDuration = numberSetting(options.settings, "ready_duration_s", 0.8);
  const breakDuration = numberSetting(options.settings, "break_duration_s", 1.2);
  const itiDuration = numberSetting(options.settings, "iti_duration_s", 0.8);

  trial.setTrialState("block_id", blockId);
  trial.setTrialState("block_idx", blockIdx);
  trial.setTrialState("block_role", plan.block_role);
  trial.setTrialState("condition_id", plan.condition_id);
  trial.setTrialState("trial_kind", plan.trial_kind);
  trial.setTrialState("is_practice", plan.is_practice);
  trial.setTrialState("tempo_ms", plan.tempo_ms);
  trial.setTrialState("tempo_s_nominal", plan.tempo_s);
  trial.setTrialState("tempo_s_runtime", plan.tempo_s);
  trial.setTrialState("sync_beats", plan.sync_beats);
  trial.setTrialState("continuation_beats", plan.continuation_beats);
  trial.setTrialState("sync_duration_s_nominal", plan.sync_duration_s);
  trial.setTrialState("sync_duration_s_runtime", plan.sync_duration_s);
  trial.setTrialState("continuation_duration_s_nominal", plan.continuation_duration_s);
  trial.setTrialState("continuation_duration_s_runtime", plan.continuation_duration_s);
  trial.setTrialState("total_tapping_duration_s_nominal", plan.total_phase_duration_s);
  trial.setTrialState("total_tapping_duration_s_runtime", plan.total_phase_duration_s);
  trial.setTrialState("tone_frequency_hz", plan.tone_frequency_hz);
  trial.setTrialState("tone_duration_s", plan.tone_duration_s);
  trial.setTrialState("tap_key", plan.tap_key);
  trial.setTrialState("start_key", plan.start_key);
  trial.setTrialState("trial_seed", plan.trial_seed);
  trial.setTrialState("overall_seed", Number(options.settings.overall_seed ?? 42044));
  trial.setTrialState("block_seed", options.blockSeed ?? null);
  trial.setTrialState("practice_trials", Number(options.settings.practice_trials ?? 1));
  trial.setTrialState("test_trials", Number(options.settings.test_trials ?? 6));
  trial.setTrialState("ready_duration_s", readyDuration);
  trial.setTrialState("break_duration_s", breakDuration);
  trial.setTrialState("iti_duration_s", itiDuration);

  addReadyStage(trial, options.stimBank, plan, blockId, blockIdx, plan.block_role, readyDuration);

  const syncPrefix = plan.is_practice ? "practice_sync_tapping" : "sync_tapping";
  addTappingBeats({
    trial,
    stimBank: options.stimBank,
    plan,
    blockId,
    blockIdx,
    phasePrefix: syncPrefix,
    phaseKind: "sync_tapping",
    beatTimes: plan.sync_beat_times_s,
    includeTone: true
  });

  const continuationPrefix = plan.is_practice ? "practice_continuation_tapping" : "continuation_tapping";
  addTappingBeats({
    trial,
    stimBank: options.stimBank,
    plan,
    blockId,
    blockIdx,
    phasePrefix: continuationPrefix,
    phaseKind: "continuation_tapping",
    beatTimes: plan.continuation_beat_times_s,
    includeTone: false
  });

  if (plan.is_practice) {
    const practiceBreak = trial.unit("practice_break").addStim(options.stimBank.get("practice_break_text"));
    set_trial_context(practiceBreak, {
      trial_id: trial.trial_id,
      phase: "practice_break",
      deadline_s: breakDuration,
      valid_keys: [plan.start_key],
      block_id: blockId,
      condition_id: plan.condition_id,
      task_factors: {
        phase_kind: "practice_break",
        condition_id: plan.condition_id,
        block_role: plan.block_role,
        trial_kind: plan.trial_kind,
        tempo_ms: plan.tempo_ms,
        tap_key: plan.tap_key,
        start_key: plan.start_key,
        trial_seed: plan.trial_seed,
        is_practice: true,
        phase_duration_s: breakDuration
      },
      stim_id: "practice_break_text"
    });
    practiceBreak.captureResponse({
      keys: [plan.start_key],
      duration: breakDuration,
      correct_keys: [plan.start_key],
      terminate_on_response: true
    });
  } else {
    const iti = trial.unit("test_iti").addStim(options.stimBank.get("fixation"));
    set_trial_context(iti, {
      trial_id: trial.trial_id,
      phase: "test_iti",
      deadline_s: itiDuration,
      valid_keys: [],
      block_id: blockId,
      condition_id: plan.condition_id,
      task_factors: {
        phase_kind: "test_iti",
        condition_id: plan.condition_id,
        block_role: plan.block_role,
        trial_kind: plan.trial_kind,
        tempo_ms: plan.tempo_ms,
        tap_key: plan.tap_key,
        trial_seed: plan.trial_seed,
        is_practice: false,
        phase_duration_s: itiDuration
      },
      stim_id: "fixation"
    });
    iti.show({ duration: itiDuration });
  }

  trial.finalize((snapshot, _runtime, helpers) => {
    const syncTapTimes = collectTapTimes(snapshot, syncPrefix, plan.sync_beat_times_s);
    const continuationTapTimes = collectTapTimes(snapshot, continuationPrefix, plan.continuation_beat_times_s);
    const syncMetrics = computeSyncMetrics(syncTapTimes, plan.sync_beat_times_s);
    const continuationMetrics = computeContinuationMetrics(
      continuationTapTimes,
      plan.continuation_beat_times_s
    );
    const tapCount = Number(syncMetrics.tap_count ?? 0) + Number(continuationMetrics.tap_count ?? 0);
    const expectedTapCount =
      Number(syncMetrics.expected_tap_count ?? 0) + Number(continuationMetrics.expected_tap_count ?? 0);
    const firstRt =
      (syncMetrics.first_tap_rt_s as number | null) ??
      (continuationMetrics.first_tap_rt_s as number | null) ??
      null;

    for (const [key, value] of Object.entries(syncMetrics)) {
      helpers.setTrialState(`sync_${key}`, value);
    }
    for (const [key, value] of Object.entries(continuationMetrics)) {
      helpers.setTrialState(`continuation_${key}`, value);
    }
    helpers.setTrialState("tap_count", tapCount);
    helpers.setTrialState("expected_tap_count", expectedTapCount);
    helpers.setTrialState("miss_count", Math.max(0, expectedTapCount - tapCount));
    helpers.setTrialState("response_received", tapCount > 0);
    helpers.setTrialState("response_label", tapCount > 0 ? plan.tap_key : null);
    helpers.setTrialState("response_rt_s", firstRt);
    helpers.setTrialState(
      "trial_elapsed_s",
      readyDuration + plan.total_phase_duration_s + (plan.is_practice ? breakDuration : itiDuration)
    );
  });

  return trial;
}

export { runTrial as run_trial };

export default runTrial;
