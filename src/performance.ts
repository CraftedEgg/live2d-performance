// 表演编排：缓存、模型生成、时间线、舞台命令四者的接线。
//
// 这一层不碰渲染也不碰存储，只做三件事：
//   1. 语义键归一，查缓存
//   2. 没命中才问模型（并让模型改写而不是从零写）
//   3. 播之前先过超速修正，再发命令
//
// 谁判正负反馈不在这里：那要等用户反应，只有调用方知道。

import { PerfAdapt, PerfReplay, type PerformanceCache, type PerfVariant } from './cache.js';
import {
  PerfRepeatPolicy,
  maxSpeechStretch,
  normalizeSemantic,
  perfRepeatPolicyFrom,
  repeatRewritePerMinute,
  repeatWindowMs,
  speechMsForText,
  unitFraction,
  type PerfRepeatPolicyValue,
} from './grammar.js';
import { compileTimeline, fitTimelineSlew, type PerformanceBeat } from './mixer.js';
import {
  fitToSlew,
  instantiate,
  parseShape,
  performanceWarnings,
  speakingTickShapes,
  stretchTo,
  type NativeTracks,
  type PerformanceShape,
} from './shape.js';

/** 缓存里没有时的兜底：让模型写一段动作。 */
export type PerformanceDirector = (args: {
  semantic: string;
  intensity: number;
  seed: PerformanceShape | null;
  similarity: number;
  line: string | null;
}) => Promise<PerformanceShape | null>;

/** 发给舞台的一条 performance 命令。 */
export interface StageMessage {
  type: 'performance';
  id: string;
  beats: Array<{
    at: number;
    ms: number;
    tracks: NativeTracks;
  }>;
}

export type StageCommand = (message: StageMessage) => void;

/** 导演没给出可用的形状。reason 是给表演追踪看的一句话，不带原始响应体。 */
export class PerformanceDirectionFailure extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`PerformanceDirectionFailure(${reason})`);
    this.name = 'PerformanceDirectionFailure';
    this.reason = reason;
  }
}

/** 一句话的表演最后走了哪条路。名字就是 token 成本。 */
export const PerformanceOutcome = Object.freeze({
  replay: 'replay',
  adapt: 'adapt',
  miss: 'miss',
  skipped: 'skipped',
} as const);

export type PerformanceOutcomeValue = (typeof PerformanceOutcome)[keyof typeof PerformanceOutcome];

export interface TraceEntryInit {
  semantic: string;
  intensity: number;
  outcome: PerformanceOutcomeValue;
  ms?: number | null;
  tracks?: number;
  note?: string | null;
}

/** 一次表演留下的痕。字段是给人看的，不是给机器读的。 */
export class PerformanceTraceEntry {
  /** 归一之后的语义键，和缓存里的是同一个东西。 */
  semantic: string;
  intensity: number;
  outcome: PerformanceOutcomeValue;
  /** 实际播了多久；没播就是 null。 */
  ms: number | null;
  /** 实际发出去的轨道条数。 */
  tracks: number;
  /** 补充说明：为什么没播，或者被限幅压了多少。 */
  note: string | null;

  constructor({ semantic, intensity, outcome, ms = null, tracks = 0, note = null }: TraceEntryInit) {
    this.semantic = semantic;
    this.intensity = intensity;
    this.outcome = outcome;
    this.ms = ms;
    this.tracks = tracks;
    this.note = note;
  }

  /** 一行一条，给日志和调试面板共用。 */
  get line(): string {
    let buf = `[perf] ${String(this.outcome).padEnd(7)} key=${this.semantic} amp=${this.intensity.toFixed(2)}`;
    if (this.ms !== null) buf += ` ms=${this.ms} tracks=${this.tracks}`;
    if (this.note !== null) buf += ` (${this.note})`;
    return buf;
  }

  toString(): string {
    return this.line;
  }
}

export interface CompanionPerformanceOptions {
  cache: PerformanceCache;
  send: StageCommand;
  director?: PerformanceDirector | null;
  nowMs?: () => number;
  logger?: ((line: string) => void) | null;
  repeatPolicy?: PerfRepeatPolicyValue;
}

export class CompanionPerformance {
  readonly cache: PerformanceCache;
  readonly send: StageCommand;
  readonly director: PerformanceDirector | null;
  private readonly _nowMs: () => number;
  private readonly _logger: ((line: string) => void) | null;
  /** 重复时要不要重写。可以随时改。 */
  repeatPolicy: PerfRepeatPolicyValue;

  private _sequence = 0;
  private _tick = 0;
  private _lastTickAt = 0;
  private _directorCalls = 0;
  private readonly _lastPlayedAt = new Map<string, number>();
  private _rewriteWindowStart = 0;
  private _rewritesInWindow = 0;
  private readonly _trace: PerformanceTraceEntry[] = [];

  /** 两次句末微拍至少隔这么久。 */
  static microBeatGapMs = 900;
  /** 一轮回复里最多让模型现写几次动作。 */
  static maxDirectorCallsPerTurn = 1;
  /** 最近这么多次表演留痕。 */
  static traceCapacity = 32;

  constructor({
    cache,
    send,
    director = null,
    nowMs = () => Date.now(),
    logger = null,
    repeatPolicy = PerfRepeatPolicy.limited,
  }: CompanionPerformanceOptions) {
    this.cache = cache;
    this.send = send;
    this.director = director;
    this._nowMs = nowMs;
    this._logger = logger;
    this.repeatPolicy = perfRepeatPolicyFrom(repeatPolicy);
  }

  /** 最新在后。 */
  get trace(): PerformanceTraceEntry[] {
    return [...this._trace];
  }

  /** 新一轮回复开始。每轮重置现写配额。 */
  beginTurn(): void {
    this._directorCalls = 0;
  }

  private _record(entry: PerformanceTraceEntry): void {
    this._trace.push(entry);
    if (this._trace.length > CompanionPerformance.traceCapacity) {
      this._trace.splice(0, this._trace.length - CompanionPerformance.traceCapacity);
    }
    if (this._logger !== null) this._logger(entry.line);
  }

  /**
   * 一句台词的一次表演。返回实际播的那一条；什么都没播返回 null。
   *
   * 命中缓存不发模型请求；没命中且没有 director 时静默跳过。
   */
  async perform(
    semantic: string,
    { intensity = 1.0, line = null }: { intensity?: number; line?: string | null } = {},
  ): Promise<PerfVariant | null> {
    const key = normalizeSemantic(semantic);
    if (key.length === 0) {
      // 模型写了中文键（或纯标点）：归一之后什么都不剩。留原文，否则
      // 「她一点反应都没有」和「根本没收到标记」就分不开。
      const raw = String(semantic ?? '').trim();
      if (raw.length > 0) {
        this._record(
          new PerformanceTraceEntry({
            semantic: raw,
            intensity: unitFraction(intensity),
            outcome: PerformanceOutcome.skipped,
            note: 'key normalizes to empty',
          }),
        );
      }
      return null;
    }

    const level = unitFraction(intensity);
    // 已经说出口的部分是这句台词时长的下界；没有台词就不知道多长，不摊。
    const speech = line === null || line === undefined ? null : speechMsForText(line);
    const resolution = this.cache.resolve(key, level);

    // 同一个意思刚说过：缓存里每条种子只有一个变体，疲劳项没有变体可挑，
    // 回放就是一模一样。交给人去定要不要花 token 重写一条。
    if (resolution instanceof PerfReplay && this._shouldRewriteOnRepeat(key)) {
      this._rewritesInWindow++;
      return this._generate(
        key,
        level,
        resolution.variant.shape,
        1.0,
        PerformanceOutcome.adapt,
        line,
        speech,
        'repeat',
      );
    }

    if (resolution instanceof PerfReplay) {
      return this._play(
        resolution.variant,
        resolution.intensity,
        key,
        PerformanceOutcome.replay,
        speech,
      );
    }
    if (resolution instanceof PerfAdapt) {
      return this._generate(
        key,
        level,
        resolution.seed === null || resolution.seed === undefined ? null : resolution.seed.shape,
        resolution.similarity,
        PerformanceOutcome.adapt,
        line,
        speech,
      );
    }
    return this._generate(key, level, null, 0, PerformanceOutcome.miss, line, speech);
  }

  /** 这个键是不是刚说过，值得为她重写一条。 */
  private _shouldRewriteOnRepeat(key: string): boolean {
    const policy = this.repeatPolicy;
    if (policy === PerfRepeatPolicy.off) return false;
    const last = this._lastPlayedAt.get(key);
    if (last === undefined) return false;
    const now = this._nowMs();
    if (now - last > repeatWindowMs) return false;
    if (policy === PerfRepeatPolicy.eager) return true;
    // limited：每分钟封顶，免得每次重复都烧 80 token。
    if (now - this._rewriteWindowStart >= 60000) {
      this._rewriteWindowStart = now;
      this._rewritesInWindow = 0;
    }
    return this._rewritesInWindow < repeatRewritePerMinute;
  }

  /**
   * 一句话说完了、她还在说，补一个极小的拍。
   *
   * 不查缓存也不问模型：素材是固定的四小段，按句子边界轮着来，900ms 最多一次。
   * 不进表演追踪：它按句出现，会把真正值得看的 miss 挤出那 32 条。
   */
  microBeat({ intensity = 0.6 }: { intensity?: number } = {}): void {
    if (speakingTickShapes.length === 0) return;
    const now = this._nowMs();
    if (now - this._lastTickAt < CompanionPerformance.microBeatGapMs) return;
    this._lastTickAt = now;

    const shape = speakingTickShapes[this._tick % speakingTickShapes.length];
    this._tick++;
    this._send(shape, unitFraction(intensity), {
      key: `tick:${(this._tick - 1) % speakingTickShapes.length}`,
      outcome: PerformanceOutcome.replay,
      trace: false,
    });
  }

  /** 一次多段表演：调用方给重叠的节拍，这层只做超速修正和发送。 */
  performTimeline(id: string, beats: PerformanceBeat[]): void {
    const timeline = compileTimeline(beats);
    if (timeline === null) {
      this._record(
        new PerformanceTraceEntry({
          semantic: id,
          intensity: 1,
          outcome: PerformanceOutcome.skipped,
          note: 'no timeline',
        }),
      );
      return;
    }

    // 重叠会把单条合法的斜率加超，必须整段验一次。
    const fitted = fitTimelineSlew(timeline);
    if (fitted === null) {
      this._record(
        new PerformanceTraceEntry({
          semantic: id,
          intensity: 1,
          outcome: PerformanceOutcome.skipped,
          note: 'timeline over slew',
        }),
      );
      return;
    }

    this.send({
      type: 'performance',
      id,
      beats: fitted.beats.map((beat) => ({
        at: beat.atMs,
        ms: beat.shape.ms,
        tracks: instantiate(beat.shape, beat.intensity),
      })),
    });

    let end = 0;
    let tracks = 0;
    for (const beat of fitted.beats) {
      const stop = beat.atMs + beat.shape.ms;
      if (stop > end) end = stop;
      tracks += Object.keys(beat.shape.tracks).length;
    }
    this._record(
      new PerformanceTraceEntry({
        semantic: id,
        intensity: 1,
        outcome: PerformanceOutcome.replay,
        ms: end,
        tracks,
        note: `${fitted.beats.length} beats`,
      }),
    );
  }

  /** 记这次表演的结果。负面会累计到淘汰。 */
  settle(variant: PerfVariant | null | undefined, { positive, context = null }: { positive: boolean; context?: string | null }): void {
    if (variant === null || variant === undefined) return;
    this.cache.record(variant, { positive, context });
  }

  /** 把种子库灌进缓存。冷启动时调一次就够了。 */
  loadSeeds(json: string): number {
    let decoded: unknown;
    try {
      decoded = JSON.parse(json);
    } catch {
      return 0;
    }
    if (decoded === null || typeof decoded !== 'object' || Array.isArray(decoded)) return 0;

    const seeds = (decoded as Record<string, unknown>).seeds;
    if (!Array.isArray(seeds)) return 0;

    let loaded = 0;
    for (const item of seeds) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
      const record = item as Record<string, unknown>;
      const semantic = record.semantic;
      if (typeof semantic !== 'string') continue;

      const key = normalizeSemantic(semantic);
      if (key.length === 0) continue;

      const shape = parseShape(record.shape);
      if (shape === null) continue;

      this.cache.add(key, shape);
      loaded++;
    }
    return loaded;
  }

  private _play(
    variant: PerfVariant,
    intensity: number,
    key: string,
    outcome: PerformanceOutcomeValue,
    speechMs: number | null = null,
    reason: string | null = null,
    warn = false,
  ): PerfVariant {
    this._send(variant.shape, intensity, {
      key,
      outcome,
      speechMs,
      reason,
      warn,
    });
    return variant;
  }

  /**
   * 把一段形状落到舞台上。缓存回放、模型生成、句末微拍最后都走这里。
   *
   * 两步修正，都只往安全的一侧走：先按强度修限幅（可能拉长），再按台词的
   * 已知长度摊开（只会让斜率更小）。
   */
  private _send(
    shape: PerformanceShape,
    intensity: number,
    {
      key,
      outcome,
      speechMs = null,
      reason = null,
      warn = false,
      trace = true,
    }: {
      key: string;
      outcome: PerformanceOutcomeValue;
      speechMs?: number | null;
      reason?: string | null;
      warn?: boolean;
      trace?: boolean;
    },
  ): void {
    // 模型写得再急，落地都是物理可接受的。
    const fitted = fitToSlew(shape, intensity);
    const notes: string[] = [];
    if (reason !== null) notes.push(reason);
    if (fitted.ms !== shape.ms) notes.push(`slew ${shape.ms}->${fitted.ms}ms`);
    // 只对模型现写的形状查软规则：缓存里的那条每次回放都会重复同一条意见。
    if (warn) notes.push(...performanceWarnings(shape, intensity));

    // 台词已经说出口的部分就是这条时长的下界。
    let played = fitted;
    if (speechMs !== null && speechMs > fitted.ms) {
      const target = Math.min(speechMs, Math.round(fitted.ms * maxSpeechStretch));
      played = stretchTo(fitted, target);
      notes.push(
        target < speechMs
          ? `speech ${speechMs}ms, held ${played.ms}ms`
          : `speech ${speechMs}ms -> ${played.ms}ms`,
      );
    }

    const tracks = instantiate(played, intensity);
    if (Object.keys(tracks).length === 0) {
      if (trace) {
        this._record(
          new PerformanceTraceEntry({
            semantic: key,
            intensity,
            outcome: PerformanceOutcome.skipped,
            note: 'no tracks after instantiate',
          }),
        );
      }
      return;
    }

    const id = `perf-${this._sequence}`;
    this._sequence++;
    this.send({
      type: 'performance',
      id,
      beats: [{ at: 0, ms: played.ms, tracks }],
    });

    if (trace) {
      this._lastPlayedAt.set(key, this._nowMs());
      this._record(
        new PerformanceTraceEntry({
          semantic: key,
          intensity,
          outcome,
          ms: played.ms,
          tracks: Object.keys(tracks).length,
          note: notes.length === 0 ? null : notes.join('; '),
        }),
      );
    }
  }

  private async _generate(
    semantic: string,
    intensity: number,
    seed: PerformanceShape | null,
    similarity: number,
    outcome: PerformanceOutcomeValue,
    line: string | null,
    speechMs: number | null,
    reason: string | null = null,
  ): Promise<PerfVariant | null> {
    // 一轮只让模型现写几次。再多的跳过。
    if (this._directorCalls >= CompanionPerformance.maxDirectorCallsPerTurn) {
      this._record(
        new PerformanceTraceEntry({
          semantic,
          intensity,
          outcome: PerformanceOutcome.skipped,
          note: 'turn cap',
        }),
      );
      return null;
    }

    const write = this.director;
    if (write === null || write === undefined) {
      this._record(
        new PerformanceTraceEntry({
          semantic,
          intensity,
          outcome: PerformanceOutcome.skipped,
          note: 'no director',
        }),
      );
      return null;
    }

    this._directorCalls++;
    let shape: PerformanceShape | null;
    try {
      shape = await write({
        semantic,
        intensity,
        seed,
        similarity,
        line,
      });
    } catch (error) {
      if (error instanceof PerformanceDirectionFailure) {
        this._record(
          new PerformanceTraceEntry({
            semantic,
            intensity,
            outcome: PerformanceOutcome.skipped,
            note: error.reason,
          }),
        );
        return null;
      }
      this._record(
        new PerformanceTraceEntry({
          semantic,
          intensity,
          outcome: PerformanceOutcome.skipped,
          note: 'director failed',
        }),
      );
      return null;
    }

    if (shape === null || shape === undefined || Object.keys(shape.tracks).length === 0) {
      this._record(
        new PerformanceTraceEntry({
          semantic,
          intensity,
          outcome: PerformanceOutcome.skipped,
          note: 'director returned nothing',
        }),
      );
      return null;
    }

    // 入库的是模型原始产出，不是压过强度的版本：强度是每次演出的参数。
    const variant = this.cache.add(semantic, shape);
    return this._play(variant, intensity, semantic, outcome, speechMs, reason, true);
  }
}
