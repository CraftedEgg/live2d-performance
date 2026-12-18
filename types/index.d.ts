// Type declarations for live2d-performance (hand-written; the source is plain ESM JS).

export type ParamName =
  | 'ParamAngleX'
  | 'ParamAngleY'
  | 'ParamAngleZ'
  | 'ParamBodyAngleX'
  | 'ParamBodyAngleY'
  | 'ParamBodyAngleZ'
  | 'ParamBreath'
  | 'ParamEyeLOpen'
  | 'ParamEyeROpen'
  | 'ParamEyeBallX'
  | 'ParamEyeBallY'
  | 'ParamEyeSmile'
  | 'ParamMouthOpenY'
  | 'ParamMouthForm'
  | 'ParamBrowLY'
  | 'ParamBrowRY'
  | 'ParamBrowLAngle'
  | 'ParamBrowRAngle';

export class Keyframe {
  constructor(t: number, v: number);
  t: number;
  v: number;
}

export class PerformanceShape {
  constructor(init: {
    ms: number;
    tracks: Record<string, Keyframe[]>;
    amp: Record<string, number>;
  });
  ms: number;
  tracks: Record<string, Keyframe[]>;
  amp: Record<string, number>;
}

export function parseShape(raw: unknown): PerformanceShape | null;
export function instantiate(
  shape: PerformanceShape,
  intensity: number,
): Record<string, Array<[number, number]>>;
export function requiredMsForSlew(shape: PerformanceShape, intensity: number): number;
export function fitToSlew(shape: PerformanceShape, intensity: number): PerformanceShape;
export function sampleTrack(keys: Keyframe[], t: number): number;
export function stretchTo(shape: PerformanceShape, ms: number): PerformanceShape;
export function performanceWarnings(shape: PerformanceShape, intensity: number): string[];
export function shapeToJson(shape: PerformanceShape): {
  ms: number;
  tracks: Record<string, Array<[number, number]>>;
  amp: Record<string, number>;
};

export const speakingTickShapes: PerformanceShape[];

// grammar
export const standardParams: Record<string, [number, number]>;
export const maxDelta: Record<string, number>;
export const maxDeltaPerSecond: Record<string, number>;
export const minActionMs: number;
export const maxActionMs: number;
export const speechCharsPerSecond: number;
export const maxSpeechStretch: number;
export const repeatWindowMs: number;
export const repeatRewritePerMinute: number;
export const dominantShare: number;
export const minRiseReturnRatio: number;
export const mechanicalKeyframes: number;
export const minKeyframes: number;
export const maxKeyframes: number;
export const neutralEpsilon: number;
export const edgeTimeEpsilon: number;
export const stanceVocabulary: Set<string>;
export const leadTimeMs: Record<string, [number, number]>;
export const returnSlowdown: [number, number];
export const maxDominantParams: number;
export const microOscMaxDeg: number;

export const PerfRepeatPolicy: {
  off: 'off';
  limited: 'limited';
  eager: 'eager';
};
export type PerfRepeatPolicyValue = 'off' | 'limited' | 'eager';
export function perfRepeatPolicyFrom(stored: unknown): PerfRepeatPolicyValue;

export function speechMsForText(text: string): number;
export function asFiniteDouble(raw: unknown): number | null;
export function asInt(raw: unknown): number | null;
export function unitFraction(value: number): number;
export function normalizeSemantic(value: string): string;

// cache
export class PerfVariant {
  constructor(init: {
    id: string;
    semantic: string;
    shape: PerformanceShape;
    state?: string;
  });
  id: string;
  semantic: string;
  shape: PerformanceShape;
  state: string;
  used: number;
  positive: number;
  negative: number;
  lastUsed: Date | null;
  weight: number;
}

export class PerfEntry {
  constructor(semantic: string);
  semantic: string;
  variants: PerfVariant[];
  contexts: Record<string, number>;
  followers: Record<string, number>;
  used: number;
}

export class PerfMacro {
  constructor(init: { first: string; second: string; count: number; confidence: number });
  first: string;
  second: string;
  count: number;
  confidence: number;
}

export class PerfReplay {
  constructor(variant: PerfVariant, intensity: number);
  kind: 'replay';
  variant: PerfVariant;
  intensity: number;
}
export class PerfAdapt {
  constructor(seed: PerfVariant | null, similarity: number);
  kind: 'adapt';
  seed: PerfVariant | null;
  similarity: number;
}
export class PerfMiss {
  kind: 'miss';
}
export type PerfResolution = PerfReplay | PerfAdapt | PerfMiss;

export const PerfState: { probation: 'probation'; active: 'active'; retired: 'retired' };
export const replaySimilarity: number;
export const adaptSimilarity: number;
export const probationUses: number;
export const probationFailRate: number;
export const retireUses: number;
export const retireFailRate: number;
export const defaultMaxVariants: number;
export function similarityOf(a: string, b: string): number;

export class PerformanceCache {
  constructor(options?: { maxVariantsPerEntry?: number; clock?: () => Date });
  readonly entryCount: number;
  readonly entries: PerfEntry[];
  resolve(semantic: string, intensity: number): PerfResolution;
  add(semantic: string, shape: PerformanceShape): PerfVariant;
  record(variant: PerfVariant, options: { positive: boolean; context?: string | null }): void;
  recordSequence(first: string, second: string): void;
  mineMacros(options?: { minSupport?: number; minConfidence?: number }): PerfMacro[];
  prune(): void;
  toJson(): Record<string, unknown>;
  static fromJson(
    raw: unknown,
    options?: { maxVariantsPerEntry?: number; clock?: () => Date },
  ): PerformanceCache;
}

// mixer
export class PerformanceBeat {
  constructor(init: {
    semantic: string;
    shape: PerformanceShape;
    atMs: number;
    intensity?: number;
  });
  semantic: string;
  shape: PerformanceShape;
  atMs: number;
  intensity: number;
  scaled(factor: number): PerformanceBeat;
}

export class PerformanceTimeline {
  constructor(init: { beats: PerformanceBeat[]; durationMs: number });
  beats: PerformanceBeat[];
  durationMs: number;
  scaled(factor: number): PerformanceTimeline;
}

export class PerfSlewViolation {
  constructor(init: { param: string; atMs: number; rate: number; limit: number });
  param: string;
  atMs: number;
  rate: number;
  limit: number;
}

export function compileTimeline(beats: PerformanceBeat[]): PerformanceTimeline | null;
export function mixAt(timeline: PerformanceTimeline, tMs: number): Record<string, number>;
export function mixAtNative(timeline: PerformanceTimeline, tMs: number): Record<string, number>;
export function timelineSlewViolations(
  timeline: PerformanceTimeline,
  options?: { stepMs?: number },
): PerfSlewViolation[];
export function fitTimelineSlew(timeline: PerformanceTimeline): PerformanceTimeline | null;

// performance
export const PerformanceOutcome: {
  replay: 'replay';
  adapt: 'adapt';
  miss: 'miss';
  skipped: 'skipped';
};
export type PerformanceOutcomeValue = 'replay' | 'adapt' | 'miss' | 'skipped';

export class PerformanceDirectionFailure extends Error {
  constructor(reason: string);
  reason: string;
}

export class PerformanceTraceEntry {
  constructor(init: {
    semantic: string;
    intensity: number;
    outcome: PerformanceOutcomeValue;
    ms?: number | null;
    tracks?: number;
    note?: string | null;
  });
  semantic: string;
  intensity: number;
  outcome: PerformanceOutcomeValue;
  ms: number | null;
  tracks: number;
  note: string | null;
  readonly line: string;
}

export type PerformanceDirector = (args: {
  semantic: string;
  intensity: number;
  seed: PerformanceShape | null;
  similarity: number;
  line: string | null;
}) => Promise<PerformanceShape | null>;

export type StageMessage = {
  type: 'performance';
  id: string;
  beats: Array<{
    at: number;
    ms: number;
    tracks: Record<string, Array<[number, number]>>;
  }>;
};

export class CompanionPerformance {
  constructor(options: {
    cache: PerformanceCache;
    send: (message: StageMessage) => void;
    director?: PerformanceDirector | null;
    nowMs?: () => number;
    logger?: ((line: string) => void) | null;
    repeatPolicy?: PerfRepeatPolicyValue;
  });
  static microBeatGapMs: number;
  static maxDirectorCallsPerTurn: number;
  static traceCapacity: number;
  readonly trace: PerformanceTraceEntry[];
  repeatPolicy: PerfRepeatPolicyValue;
  beginTurn(): void;
  perform(
    semantic: string,
    options?: { intensity?: number; line?: string | null },
  ): Promise<PerfVariant | null>;
  microBeat(options?: { intensity?: number }): void;
  performTimeline(id: string, beats: PerformanceBeat[]): void;
  settle(variant: PerfVariant | null | undefined, options: { positive: boolean; context?: string | null }): void;
  loadSeeds(json: string): number;
}

// director
export function buildDirectionInput(args: {
  semantic: string;
  intensity: number;
  line?: string | null;
  seed?: PerformanceShape | null;
  similarity?: number;
}): string;
export function extractFirstJsonObject(text: string): Record<string, unknown> | null;
export function parseDirectionResponse(text: string): PerformanceShape;
export function requestPerformance(args: {
  complete: (request: { system: string; user: string }) => Promise<string>;
  direction: string;
  semantic: string;
  intensity: number;
  line?: string | null;
  seed?: PerformanceShape | null;
  similarity?: number;
}): Promise<PerformanceShape>;
export function createDirector(args: {
  complete: (request: { system: string; user: string }) => Promise<string>;
  direction: string;
}): PerformanceDirector;

// stage
export function sampleNative(keys: Array<[number, number]>, t: number): number;

export class PerformanceStage {
  constructor(options: {
    apply: (param: string, offset: number) => void;
    now?: () => number;
  });
  readonly activeCount: number;
  play(message: { beats?: StageMessage['beats'] }, nowMs?: number): void;
  update(nowMs?: number): void;
  stop(): void;
}

export function createCubismSink(
  model: { addParameterValueById: (id: string, value: number) => void },
  options?: { alias?: Map<string, unknown> | Record<string, unknown> | null },
): (param: string, offset: number) => void;
