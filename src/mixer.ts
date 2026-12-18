// 表演时间线：把几条动作排到时间轴上，算重叠处的合成结果。
//
// 分工：这里只做「编译」和「验证」，逐帧求和仍然在运行时里做。
// 原因很简单——60fps 的每一帧都过一次宿主↔脚本桥不现实，而轨道定义只要发一次。
// 这里存在的意义是：在发出去之前就能回答「这几条叠在一起会不会抽风」。
//
// 重叠是必要的。真人不把一个动作做完才做下一个：偏头到一半就开始咽口水，
// 点头收势还没结束眼神已经回来了。轨道首尾归零保证了叠加不会跳，但没保证
// 叠加速度不超限——所以要在编译期采样验证。

import { maxDelta, maxDeltaPerSecond, unitFraction, type ParamName } from './grammar.js';
import { sampleTrack, type PerformanceShape } from './shape.js';

/** 时间线上的一条动作。 */
export class PerformanceBeat {
  semantic: string;
  shape: PerformanceShape;
  /** 相对整段起点的时间，毫秒。 */
  atMs: number;
  intensity: number;

  constructor({
    semantic,
    shape,
    atMs,
    intensity = 1.0,
  }: {
    semantic: string;
    shape: PerformanceShape;
    atMs: number;
    intensity?: number;
  }) {
    this.semantic = semantic;
    this.shape = shape;
    this.atMs = atMs;
    this.intensity = intensity;
  }

  scaled(factor: number): PerformanceBeat {
    return new PerformanceBeat({
      semantic: this.semantic,
      shape: this.shape,
      atMs: this.atMs,
      intensity: this.intensity * factor,
    });
  }
}

/** 编译好的整段表演。 */
export class PerformanceTimeline {
  /** 按 atMs 升序。 */
  beats: PerformanceBeat[];
  durationMs: number;

  constructor({ beats, durationMs }: { beats: PerformanceBeat[]; durationMs: number }) {
    this.beats = beats;
    this.durationMs = durationMs;
  }

  scaled(factor: number): PerformanceTimeline {
    return new PerformanceTimeline({
      beats: this.beats.map((beat) => beat.scaled(factor)),
      durationMs: this.durationMs,
    });
  }
}

/** 一处超速。 */
export class PerfSlewViolation {
  param: string;
  atMs: number;
  /** 采样到的速度，原生单位/秒。 */
  rate: number;
  /** 这个参数允许的上限。 */
  limit: number;

  constructor({ param, atMs, rate, limit }: { param: string; atMs: number; rate: number; limit: number }) {
    this.param = param;
    this.atMs = atMs;
    this.rate = rate;
    this.limit = limit;
  }
}

/** 排好时间轴。空输入返回 null。 */
export function compileTimeline(beats: PerformanceBeat[]): PerformanceTimeline | null {
  const live = beats
    .filter((beat) => Object.keys(beat.shape.tracks).length > 0)
    .sort((a, b) => a.atMs - b.atMs);
  if (live.length === 0) return null;

  let end = 0;
  for (const beat of live) {
    const stop = beat.atMs + beat.shape.ms;
    if (stop > end) end = stop;
  }
  return new PerformanceTimeline({ beats: live, durationMs: end });
}

/** 原生单位下的合计，未夹范围。给测试和验证用。 */
export function mixAt(timeline: PerformanceTimeline, tMs: number): Record<string, number> {
  const sum: Record<string, number> = {};
  for (const beat of timeline.beats) {
    const local = tMs - beat.atMs;
    if (local < 0 || local > beat.shape.ms) continue;
    const u = beat.shape.ms === 0 ? 1.0 : local / beat.shape.ms;
    const weight = unitFraction(beat.intensity);
    for (const [name, keys] of Object.entries(beat.shape.tracks)) {
      const value = sampleTrack(keys, u) * beat.shape.amp[name] * weight;
      sum[name] = (sum[name] ?? 0) + value;
    }
  }
  return sum;
}

/** 原生单位下的合计，已夹到单参数的幅度上限。 */
export function mixAtNative(timeline: PerformanceTimeline, tMs: number): Record<string, number> {
  const clamped: Record<string, number> = {};
  for (const [name, value] of Object.entries(mixAt(timeline, tMs))) {
    const ceiling = maxDelta[name as ParamName] ?? 0;
    clamped[name] = Math.min(ceiling, Math.max(-ceiling, value));
  }
  return clamped;
}

/**
 * 采样检查整段有没有超速的地方。
 *
 * 单条轨道各自合法不等于叠起来合法：两条同向的曲线在同一窗口相加，合成斜率
 * 可能是单条的两倍。这个检查只在编译期跑一次，不占每帧预算。
 */
export function timelineSlewViolations(
  timeline: PerformanceTimeline,
  { stepMs = 8 }: { stepMs?: number } = {},
): PerfSlewViolation[] {
  const violations: PerfSlewViolation[] = [];
  const params = new Set<string>();
  for (const beat of timeline.beats) {
    for (const name of Object.keys(beat.shape.tracks)) params.add(name);
  }

  for (const param of params) {
    const limit = maxDeltaPerSecond[param as ParamName];
    if (limit === undefined) continue;

    let previous = paramAt(timeline, param, 0);
    let worst = 0.0;
    let worstAt = 0.0;

    for (let t = stepMs; t <= timeline.durationMs; t += stepMs) {
      const current = paramAt(timeline, param, t);
      const rate = (Math.abs(current - previous) * 1000) / stepMs;
      if (rate > worst) {
        worst = rate;
        worstAt = t;
      }
      previous = current;
    }

    if (worst > limit) {
      violations.push(new PerfSlewViolation({ param, atMs: worstAt, rate: worst, limit }));
    }
  }

  return violations;
}

/**
 * 把整段的强度压到不超速为止。压不下去返回 null，调用方丢掉这段表演。
 *
 * 压强度而不是拉时长：拉时长会把 atMs 和台词锚点全部打乱，而压强度只是动作
 * 幅度小一点，节奏和语义都还在。
 *
 * 只做一遍：合成速度对强度是线性的，所以按最严的那一处比例一次压到位就够，
 * 多留 8% 余量抵消采样误差。
 */
export function fitTimelineSlew(timeline: PerformanceTimeline): PerformanceTimeline | null {
  const violations = timelineSlewViolations(timeline);
  if (violations.length === 0) return timeline;

  let scale = 1.0;
  for (const violation of violations) {
    const ratio = violation.limit / violation.rate;
    if (ratio < scale) scale = ratio;
  }

  const fitted = timeline.scaled(scale * 0.92);
  return timelineSlewViolations(fitted).length === 0 ? fitted : null;
}

function paramAt(timeline: PerformanceTimeline, param: string, tMs: number): number {
  let sum = 0.0;
  for (const beat of timeline.beats) {
    const keys = beat.shape.tracks[param];
    if (keys === undefined) continue;
    const local = tMs - beat.atMs;
    if (local < 0 || local > beat.shape.ms) continue;
    const u = beat.shape.ms === 0 ? 1.0 : local / beat.shape.ms;
    sum += sampleTrack(keys, u) * beat.shape.amp[param] * unitFraction(beat.intensity);
  }
  return sum;
}
