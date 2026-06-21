import {
  StimBank,
  SubInfo,
  TaskSettings,
  TrialBuilder,
  mountTaskApp,
  next_trial_id,
  parsePsyflowConfig,
  reset_trial_counter,
  set_trial_context,
  type CompiledTrial
} from "psyflow-web";

import { runTrial } from "./src/run_trial";
import {
  buildBlockConditions,
  resolveBlockRole,
  resolveBlockTrialCount,
  summarizeOverall
} from "./src/utils";

const TASK_ID = "H000044-tapping-synchronization-task";
const TASK_NAME = "Tapping Synchronization Task";
const TASK_DESCRIPTION =
  "Browser companion for the canonical T000044 tapping synchronization task.";

type TaskSettingsView = TaskSettings & Record<string, unknown>;

async function loadConfig() {
  const configUrl = new URL("./config/config.yaml", import.meta.url);
  const response = await fetch(configUrl);
  if (!response.ok) {
    throw new Error(`Failed to load config: ${response.status} ${response.statusText}`);
  }
  const yamlText = await response.text();
  return parsePsyflowConfig(yamlText, import.meta.url);
}

function resolveBlockSeed(settings: TaskSettingsView, blockIndex: number): number {
  const seeds = Array.isArray(settings.block_seed) ? settings.block_seed : [];
  const candidate = seeds[blockIndex];
  if (candidate != null && Number.isFinite(Number(candidate))) {
    return Number(candidate);
  }
  const fallback = Number(settings.overall_seed ?? 42044);
  return Number.isFinite(fallback) ? fallback : blockIndex + 1;
}

function numberList(value: unknown, fallback: number[]): number[] {
  if (!Array.isArray(value)) {
    return fallback;
  }
  const parsed = value.map(Number).filter((item) => Number.isFinite(item));
  return parsed.length > 0 ? parsed : fallback;
}

function createInstructionTrial(stimBank: StimBank, settings: TaskSettingsView): CompiledTrial {
  const trial = new TrialBuilder({
    trial_id: "instruction",
    block_id: "instruction",
    trial_index: -1,
    condition: "instruction"
  });
  const unit = trial.unit("instruction").addStim(
    stimBank.get_and_format("instruction_text", {
      practice_trials: settings.practice_trials ?? 1,
      test_trials: settings.test_trials ?? 6,
      tap_key: "space"
    })
  );
  if (Boolean(settings.voice_enabled) && stimBank.has("instruction_text_voice")) {
    unit.addStim(stimBank.get("instruction_text_voice"));
  }
  set_trial_context(unit, {
    trial_id: trial.trial_id,
    phase: "instruction",
    deadline_s: null,
    valid_keys: ["space"],
    block_id: "instruction",
    condition_id: "instruction",
    task_factors: {
      phase: "instruction",
      practice_trials: settings.practice_trials ?? 1,
      test_trials: settings.test_trials ?? 6,
      tap_key: "space"
    },
    stim_id: "instruction_text"
  });
  unit.waitAndContinue({ keys: ["space"] });
  return trial.build();
}

function createGoodbyeTrial(stimBank: StimBank): CompiledTrial {
  const trial = new TrialBuilder({
    trial_id: "good_bye",
    block_id: "good_bye",
    trial_index: 9999,
    condition: "good_bye"
  });
  const unit = trial.unit("good_bye").addStim((_, runtime) => {
    const summary = summarizeOverall(runtime.getReducedRows());
    return stimBank.get_and_format("good_bye_text", {
      trial_count: summary.trial_count,
      practice_trials: summary.practice_trials,
      test_trials: summary.test_trials,
      mean_sync_abs_asynchrony_ms: summary.mean_sync_abs_asynchrony_ms,
      mean_continuation_iti_ms: summary.mean_continuation_iti_ms,
      continuation_iti_cv: summary.continuation_iti_cv,
      miss_rate: summary.miss_rate,
      total_elapsed_min: summary.total_elapsed_min
    });
  });
  set_trial_context(unit, {
    trial_id: trial.trial_id,
    phase: "good_bye",
    deadline_s: null,
    valid_keys: ["space"],
    block_id: "good_bye",
    condition_id: "good_bye",
    task_factors: {
      phase: "good_bye"
    },
    stim_id: "good_bye_text"
  });
  unit.waitAndContinue({ keys: ["space"] });
  return trial.build();
}

function buildTrials(settings: TaskSettingsView, stimBank: StimBank): CompiledTrial[] {
  reset_trial_counter();
  const totalBlocks = Math.max(1, Number(settings.total_blocks ?? 2));
  const trials: CompiledTrial[] = [createInstructionTrial(stimBank, settings)];

  for (let blockIdx = 0; blockIdx < totalBlocks; blockIdx += 1) {
    const blockRole = resolveBlockRole(blockIdx);
    const blockTrialCount = resolveBlockTrialCount(settings, blockRole);
    const blockSeed = resolveBlockSeed(settings, blockIdx);
    const blockId = `block_${String(blockIdx).padStart(2, "0")}_${blockRole}`;
    const conditions = buildBlockConditions({
      blockRole,
      nTrials: blockTrialCount,
      seed: blockSeed,
      practiceTempoMs: Number(settings.practice_tempo_ms ?? 600),
      tempoLevelsMs: numberList(settings.tempo_levels_ms, [450, 600, 750])
    });

    for (const [trialIndex, condition] of conditions.entries()) {
      const trial = new TrialBuilder({
        trial_id: next_trial_id(),
        block_id: blockId,
        trial_index: trialIndex,
        condition
      });
      runTrial(trial, condition, {
        settings,
        stimBank,
        blockIdx,
        blockSeed,
        blockRole,
        blockTrialOffset: 0,
        blockTrialCount
      });
      trials.push(trial.build());
    }
  }

  trials.push(createGoodbyeTrial(stimBank));
  return trials;
}

export async function main(root: HTMLElement): Promise<unknown> {
  const parsed = await loadConfig();
  const settings = TaskSettings.from_dict(parsed.task_config) as TaskSettingsView;
  settings.triggers = parsed.trigger_config;

  const subInfo = new SubInfo(parsed.subform_config);
  const stimBank = new StimBank(parsed.stim_config);

  if (Boolean(settings.voice_enabled)) {
    const voiceName =
      typeof settings.voice_name === "string" && settings.voice_name.trim().length > 0
        ? settings.voice_name
        : "zh-CN-YunyangNeural";
    stimBank.convert_to_voice("instruction_text", {
      voice: voiceName,
      fallbackToSpeech: true
    });
  }

  return mountTaskApp({
    root,
    task_id: TASK_ID,
    task_name: TASK_NAME,
    task_description: TASK_DESCRIPTION,
    settings,
    subInfo,
    stimBank,
    buildTrials: () => buildTrials(settings, stimBank)
  });
}

export default main;
