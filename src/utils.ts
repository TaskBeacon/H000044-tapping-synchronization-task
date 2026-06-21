export const DEFAULT_TEMPO_LEVELS_MS = [450, 600, 750];

export type TappingPlan = {
  condition_id: string;
  block_role: "practice" | "test";
  trial_kind: string;
  tempo_ms: number;
  tempo_s: number;
  sync_beats: number;
  continuation_beats: number;
  sync_duration_s: number;
  continuation_duration_s: number;
  total_phase_duration_s: number;
  tone_frequency_hz: number;
  tone_duration_s: number;
  tap_key: string;
  start_key: string;
  trial_seed: number;
  sync_beat_times_s: number[];
  continuation_beat_times_s: number[];
  is_practice: boolean;
};

function makeSeededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], seed: number): T[] {
  const rng = makeSeededRandom(seed);
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

export function stableSeed(...parts: unknown[]): number {
  const blob = parts.map((part) => JSON.stringify(part)).join("\0");
  let hash = 2166136261;
  for (let index = 0; index < blob.length; index += 1) {
    hash ^= blob.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveBlockRole(blockIdx: number): "practice" | "test" {
  return Number(blockIdx) <= 0 ? "practice" : "test";
}

export function resolveBlockTrialCount(
  settings: Record<string, unknown>,
  blockRole: "practice" | "test"
): number {
  const value = blockRole === "practice" ? settings.practice_trials ?? 1 : settings.test_trials ?? 6;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(1, Math.floor(parsed)) : blockRole === "practice" ? 1 : 6;
}

export function buildBlockConditions(options: {
  blockRole: "practice" | "test";
  nTrials: number;
  seed: number;
  practiceTempoMs: number;
  tempoLevelsMs: number[];
}): string[] {
  const nTrials = Math.max(1, Math.floor(options.nTrials));
  if (options.blockRole === "practice") {
    return new Array(nTrials).fill(`practice_${Math.floor(options.practiceTempoMs)}`);
  }
  const levels = options.tempoLevelsMs.length > 0 ? options.tempoLevelsMs : DEFAULT_TEMPO_LEVELS_MS;
  const sequence: string[] = [];
  while (sequence.length < nTrials) {
    sequence.push(...levels.map((tempo) => `tempo_${Math.floor(Number(tempo))}`));
  }
  return shuffle(sequence.slice(0, nTrials), options.seed);
}

export function parseCondition(condition: unknown): {
  condition_id: string;
  block_role: "practice" | "test";
  trial_kind: string;
  tempo_ms: number;
  is_practice: boolean;
} {
  const token = String(condition ?? "").trim().toLowerCase().replace(/\s+/g, "_");
  if (token.startsWith("practice_")) {
    const tempo = Number(token.split("_")[1] ?? 600);
    return {
      condition_id: token,
      block_role: "practice",
      trial_kind: token,
      tempo_ms: Number.isFinite(tempo) ? tempo : 600,
      is_practice: true
    };
  }
  if (token.startsWith("tempo_")) {
    const tempo = Number(token.split("_")[1] ?? 600);
    return {
      condition_id: token,
      block_role: "test",
      trial_kind: token,
      tempo_ms: Number.isFinite(tempo) ? tempo : 600,
      is_practice: false
    };
  }
  throw new Error(`Unsupported tapping condition: ${String(condition)}`);
}

function numberSetting(settings: Record<string, unknown>, key: string, fallback: number): number {
  const parsed = Number(settings[key]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function buildTrialPlan(options: {
  condition: string;
  blockIdx: number;
  trialIndex: number;
  overallSeed: number;
  settings: Record<string, unknown>;
}): TappingPlan {
  const parsed = parseCondition(options.condition);
  const tempoMs =
    parsed.block_role === "practice"
      ? numberSetting(options.settings, "practice_tempo_ms", parsed.tempo_ms)
      : parsed.tempo_ms;
  const tempoS = tempoMs / 1000;
  const syncBeats = Math.max(1, Math.floor(numberSetting(options.settings, "sync_beats", 10)));
  const continuationBeats = Math.max(1, Math.floor(numberSetting(options.settings, "continuation_beats", 30)));
  const trialSeed = stableSeed(options.overallSeed, options.blockIdx, options.trialIndex, parsed.condition_id);

  return {
    condition_id: parsed.condition_id,
    block_role: parsed.block_role,
    trial_kind: parsed.trial_kind,
    tempo_ms: tempoMs,
    tempo_s: tempoS,
    sync_beats: syncBeats,
    continuation_beats: continuationBeats,
    sync_duration_s: syncBeats * tempoS,
    continuation_duration_s: continuationBeats * tempoS,
    total_phase_duration_s: (syncBeats + continuationBeats) * tempoS,
    tone_frequency_hz: numberSetting(options.settings, "tone_frequency_hz", 1319),
    tone_duration_s: numberSetting(options.settings, "tone_duration_s", 0.1),
    tap_key: String(options.settings.tap_key ?? "space").trim().toLowerCase(),
    start_key: String(options.settings.start_key ?? "space").trim().toLowerCase(),
    trial_seed: trialSeed,
    sync_beat_times_s: new Array(syncBeats).fill(0).map((_, index) => Number((index * tempoS).toFixed(6))),
    continuation_beat_times_s: new Array(continuationBeats).fill(0).map((_, index) => Number((index * tempoS).toFixed(6))),
    is_practice: parsed.is_practice
  };
}

function safeMean(values: number[]): number {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function safeCv(values: number[]): number {
  if (values.length < 2) {
    return 0;
  }
  const mean = safeMean(values);
  if (mean === 0) {
    return 0;
  }
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

export function computeSyncMetrics(tapTimesS: number[], beatTimesS: number[]): Record<string, unknown> {
  const paired = Math.min(tapTimesS.length, beatTimesS.length);
  const asynchroniesS = new Array(paired).fill(0).map((_, index) => tapTimesS[index] - beatTimesS[index]);
  return {
    tap_count: tapTimesS.length,
    expected_tap_count: beatTimesS.length,
    paired_tap_count: paired,
    first_tap_rt_s: tapTimesS[0] ?? null,
    mean_asynchrony_ms: safeMean(asynchroniesS) * 1000,
    mean_abs_asynchrony_ms: safeMean(asynchroniesS.map(Math.abs)) * 1000,
    omission_count: Math.max(0, beatTimesS.length - tapTimesS.length),
    extra_tap_count: Math.max(0, tapTimesS.length - beatTimesS.length),
    tap_times_s_json: JSON.stringify(tapTimesS.map((value) => Number(value.toFixed(6)))),
    beat_times_s_json: JSON.stringify(beatTimesS.map((value) => Number(value.toFixed(6)))),
    asynchronies_ms_json: JSON.stringify(asynchroniesS.map((value) => Number((value * 1000).toFixed(3))))
  };
}

export function computeContinuationMetrics(tapTimesS: number[], beatTimesS: number[]): Record<string, unknown> {
  const paired = Math.min(tapTimesS.length, beatTimesS.length);
  const asynchroniesS = new Array(paired).fill(0).map((_, index) => tapTimesS[index] - beatTimesS[index]);
  const intervalsS = tapTimesS.slice(1).map((value, index) => value - tapTimesS[index]);
  return {
    tap_count: tapTimesS.length,
    expected_tap_count: beatTimesS.length,
    paired_tap_count: paired,
    first_tap_rt_s: tapTimesS[0] ?? null,
    mean_asynchrony_ms: safeMean(asynchroniesS) * 1000,
    mean_abs_asynchrony_ms: safeMean(asynchroniesS.map(Math.abs)) * 1000,
    mean_iti_ms: safeMean(intervalsS) * 1000,
    iti_cv: safeCv(intervalsS),
    omission_count: Math.max(0, beatTimesS.length - tapTimesS.length),
    extra_tap_count: Math.max(0, tapTimesS.length - beatTimesS.length),
    tap_times_s_json: JSON.stringify(tapTimesS.map((value) => Number(value.toFixed(6)))),
    beat_times_s_json: JSON.stringify(beatTimesS.map((value) => Number(value.toFixed(6)))),
    intervals_s_json: JSON.stringify(intervalsS.map((value) => Number(value.toFixed(6)))),
    asynchronies_ms_json: JSON.stringify(asynchroniesS.map((value) => Number((value * 1000).toFixed(3))))
  };
}

function asNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function summarizeOverall(rows: Array<Record<string, unknown>>): Record<string, number> {
  if (rows.length === 0) {
    return {
      trial_count: 0,
      practice_trials: 0,
      test_trials: 0,
      response_count: 0,
      tap_count: 0,
      miss_count: 0,
      mean_sync_abs_asynchrony_ms: 0,
      mean_sync_asynchrony_ms: 0,
      mean_continuation_abs_asynchrony_ms: 0,
      mean_continuation_iti_ms: 0,
      continuation_iti_cv: 0,
      mean_first_tap_rt_s: 0,
      miss_rate: 0,
      total_elapsed_s: 0,
      total_elapsed_min: 0
    };
  }

  const practiceRows = rows.filter((row) => String(row.block_role ?? "").toLowerCase() === "practice");
  const testRows = rows.filter((row) => String(row.block_role ?? "").toLowerCase() === "test");
  const scoredRows = testRows.length > 0 ? testRows : rows;
  const expectedTaps = scoredRows.reduce((sum, row) => sum + Number(row.expected_tap_count ?? 0), 0);
  const observedTaps = scoredRows.reduce((sum, row) => sum + Number(row.tap_count ?? 0), 0);
  const missCount = Math.max(0, expectedTaps - observedTaps);
  const firstRtValues = scoredRows
    .map((row) => asNumber(row.response_rt_s))
    .filter((value): value is number => value != null);

  return {
    trial_count: rows.length,
    practice_trials: practiceRows.length,
    test_trials: testRows.length,
    response_count: scoredRows.filter((row) => Boolean(row.response_received)).length,
    tap_count: observedTaps,
    miss_count: missCount,
    mean_sync_abs_asynchrony_ms: safeMean(scoredRows.map((row) => Number(row.sync_mean_abs_asynchrony_ms ?? 0))),
    mean_sync_asynchrony_ms: safeMean(scoredRows.map((row) => Number(row.sync_mean_asynchrony_ms ?? 0))),
    mean_continuation_abs_asynchrony_ms: safeMean(scoredRows.map((row) => Number(row.continuation_mean_abs_asynchrony_ms ?? 0))),
    mean_continuation_iti_ms: safeMean(scoredRows.map((row) => Number(row.continuation_mean_iti_ms ?? 0))),
    continuation_iti_cv: safeMean(scoredRows.map((row) => Number(row.continuation_iti_cv ?? 0))),
    mean_first_tap_rt_s: safeMean(firstRtValues),
    miss_rate: expectedTaps > 0 ? missCount / expectedTaps : 0,
    total_elapsed_s: rows.reduce((sum, row) => sum + Number(row.trial_elapsed_s ?? 0), 0),
    total_elapsed_min: rows.reduce((sum, row) => sum + Number(row.trial_elapsed_s ?? 0), 0) / 60
  };
}
