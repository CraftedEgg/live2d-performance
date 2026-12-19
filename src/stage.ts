// 运行时适配器：把 CompanionPerformance 发出来的 performance 命令逐帧变成
// 加性偏移，交给宿主的 sink 加到 Live2D 参数上。
//
// 这一层和框架无关：它只认「beat = {at, ms, tracks}」这个格式，以及一个
// apply(param, nativeOffset) 回调。宿主（任何持有 Cubism Web 模型的前端）
// 各自接自己的 sink 即可，库里不假设页面长什么样。
//
// 偏移是加性的：最终值 = 基础值 + 偏移。基础值（表情、眨眼、口型、物理）
// 由宿主每帧决定，所以本层必须在宿主写完之后、渲染之前调用。

import { STANDARD_PARAM_NAMES } from './grammar.js';
import type { StanceSink } from './stance.js';

/** [t, native] 关键帧。 */
export type NativeKey = [number, number];

/** 清理过的 tracks：只含可用轨道。 */
export type CleanTracks = Record<string, NativeKey[]>;

export interface StageBeatInput {
  at?: number;
  ms?: number;
  tracks?: unknown;
}

export interface StageMessageInput {
  beats?: StageBeatInput[];
}

/**
 * 在 [t, native] 关键帧上取 t 处的值，smoothstep 插值。
 */
export function sampleNative(keys: NativeKey[], t: number): number {
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, v0] = keys[i - 1];
      const [t1, v1] = keys[i];
      const k = t1 - t0 === 0 ? 1 : (t - t0) / (t1 - t0);
      const smooth = k * k * (3 - 2 * k);
      return v0 + (v1 - v0) * smooth;
    }
  }
  return keys[keys.length - 1][1];
}

/**
 * 把宿主传来的 tracks 清理成可以安全播的格式（只挡 NaN/坏结构）。
 * 范围、归零、限幅已经在 shape.ts / mixer.ts 里查过，这里只挡会让参数变成
 * NaN 的东西。
 */
function cleanTracks(raw: unknown): CleanTracks | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const clean: CleanTracks = {};
  let kept = 0;
  for (const [param, keys] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(keys) || keys.length < 2) continue;
    const usable = keys.every(
      (k): k is NativeKey =>
        Array.isArray(k) && k.length === 2 && Number.isFinite(k[0]) && Number.isFinite(k[1]),
    );
    if (!usable) continue;
    clean[param] = keys as NativeKey[];
    kept++;
  }
  return kept > 0 ? clean : null;
}

function defaultNow(): number {
  const g = globalThis as { performance?: { now?: () => number } };
  return g.performance !== undefined && typeof g.performance.now === 'function'
    ? g.performance.now()
    : Date.now();
}

interface ActiveBeat {
  startMs: number;
  ms: number;
  tracks: CleanTracks;
}

export interface PerformanceStageOptions {
  apply: (param: string, offset: number) => void;
  now?: () => number;
}

/** 一帧一帧播放 performance 命令的舞台。 */
export class PerformanceStage {
  private readonly _apply: (param: string, offset: number) => void;
  private readonly _now: () => number;
  private _beats: ActiveBeat[] = [];

  constructor({ apply, now = defaultNow }: PerformanceStageOptions) {
    this._apply = apply;
    this._now = now;
  }

  /** 当前排队的 beat 数（含还没到时间的）。 */
  get activeCount(): number {
    return this._beats.length;
  }

  /**
   * 接受一条 performance 命令（CompanionPerformance 的 send 回调直接给这个）。
   * 新的一次表演会替换掉旧的未播完的 beat。
   */
  play(message: StageMessageInput | null | undefined, nowMs: number = this._now()): void {
    this._beats = [];
    if (message === null || typeof message !== 'object' || !Array.isArray(message.beats)) return;

    for (const beat of message.beats) {
      if (beat === null || typeof beat !== 'object') continue;
      const ms = Number(beat.ms);
      if (!Number.isFinite(ms) || ms <= 0) continue;
      const tracks = cleanTracks(beat.tracks);
      if (tracks === null) continue;
      const at = Number(beat.at);
      const startMs = nowMs + (Number.isFinite(at) && at > 0 ? at : 0);
      this._beats.push({ startMs, ms, tracks });
    }
  }

  /**
   * 每帧调用一次：把当前帧的偏移加进模型。必须在宿主写完基础参数之后、
   * 物理/渲染之前调用。
   */
  update(nowMs: number = this._now()): void {
    const keep: ActiveBeat[] = [];
    for (const beat of this._beats) {
      if (nowMs < beat.startMs) {
        keep.push(beat);
        continue;
      }
      const p = (nowMs - beat.startMs) / beat.ms;
      if (p >= 1) continue;
      keep.push(beat);
      for (const [param, keys] of Object.entries(beat.tracks)) {
        this._apply(param, sampleNative(keys, p));
      }
    }
    this._beats = keep;
  }

  /** 立刻清空所有未播完的 beat。打断、停止、切角色时调用。 */
  stop(): void {
    this._beats = [];
  }
}

export interface CubismModelLike {
  addParameterValueById(id: string, value: number): void;
}

export interface AliasEntry {
  ids?: string[];
  id?: string;
  scale?: number;
}

export type AliasMap = Map<string, AliasEntry | AliasEntry[]> | Record<string, AliasEntry | AliasEntry[]>;

/**
 * 给 Cubism 模型做一个 sink：把标准参数名映射到模型自己的参数 id。
 *
 * model 只需要有 addParameterValueById(id, value)（Cubism Web 的 CubismModel
 * 就有）。alias 可以是 Map 或普通对象：
 *   { ParamAngleX: { ids: ['ParamAngleX'], scale: 1 } }
 * 或 { ParamAngleX: [{ id: 'ParamAngleX', scale: 1 }] }。
 * 不传 alias 时按同名参数直接加。
 */
export function createCubismSink(
  model: CubismModelLike,
  { alias = null }: { alias?: AliasMap | null } = {},
): (param: string, offset: number) => void {
  return (param, offset) => {
    const link =
      alias === null
        ? undefined
        : alias instanceof Map
          ? alias.get(param)
          : (alias as Record<string, AliasEntry | AliasEntry[] | undefined>)[param];
    if (link === undefined || link === null) {
      model.addParameterValueById(param, offset);
      return;
    }
    if (Array.isArray(link)) {
      for (const entry of link) model.addParameterValueById(entry.id ?? param, offset * (entry.scale ?? 1));
      return;
    }
    const ids = Array.isArray(link.ids) ? link.ids : [link.id ?? param];
    const scale = link.scale ?? 1;
    for (const id of ids) model.addParameterValueById(id, offset * scale);
  };
}

/**
 * 一个 Cubism Web SDK 的 CubismId 句柄长这样（只有 isEqual 是稳定的）。
 * `id.isEqual('ParamAngleX')` 等价于比较字符串。
 */
export interface CubismWebIdLike {
  isEqual(other: string): boolean;
}

/** Cubism Web SDK 的 CubismModel 里我们用的那几个方法。 */
export interface CubismWebModelLike {
  getParameterCount(): number;
  getParameterId(index: number): CubismWebIdLike | null | undefined;
  addParameterValueById(id: unknown, value: number, weight?: number): void;
}

/**
 * 给 Cubism Web SDK 的 CubismModel 做 sink。
 *
 * 和 `createCubismSink` 的区别：Cubism Web 的 `addParameterValueById` 只认
 * `getParameterId(i)` 给的 CubismId 句柄，传字符串不会报错，而是被塞进
 * 「不存在的参数」桶里（对渲染毫无影响，极难查）。这里在挂载时按
 * `getParameterId(i).isEqual(name)` 把标准参数名（以及 alias 里提到的 id）
 * 一次性解析成句柄，所以调用方照常写 `ParamAngleX` 就行。
 */
export function createCubismWebSink(
  model: CubismWebModelLike,
  { alias = null }: { alias?: AliasMap | null } = {},
): (param: string, offset: number) => void {
  const wanted = new Set<string>(STANDARD_PARAM_NAMES);
  const collect = (entry: AliasEntry) => {
    if (entry.id) wanted.add(entry.id);
    if (Array.isArray(entry.ids)) for (const id of entry.ids) wanted.add(id);
  };
  if (alias !== null && alias !== undefined) {
    const links = alias instanceof Map ? [...alias.values()] : Object.values(alias);
    for (const link of links) {
      if (link === null || link === undefined) continue;
      if (Array.isArray(link)) link.forEach(collect);
      else collect(link);
    }
  }
  const handles = new Map<string, unknown>();
  const count = model.getParameterCount();
  for (let i = 0; i < count; i++) {
    const id = model.getParameterId(i);
    if (id === null || id === undefined) continue;
    for (const name of wanted) if (id.isEqual(name)) handles.set(name, id);
  }
  const applying: CubismModelLike = {
    addParameterValueById: (name: string, value: number) => {
      const id = handles.get(name);
      if (id !== undefined) model.addParameterValueById(id, value);
    },
  };
  return createCubismSink(applying, { alias });
}

// ── 状态层（表情）用的 sink ───────────────────────────────────────────────
//
// 状态层要三种写法，所以 sink 从一个函数变成一个对象：
//   add       → addParameterValueById
//   multiply  → multiplyParameterValueById(id, factor, weight)
//   overwrite → setParameterValueById(id, value, weight)   // 内部就是 lerp
// Cubism Web SDK 的 CubismModel 三个都有；只有 add 的宿主降级成 add 即可
// （StanceStage 会把降级报告给 onFallback）。

/** 三个写参数接口；后两个可以没有。 */
export interface CubismModelFullLike extends CubismModelLike {
  multiplyParameterValueById?(id: string, value: number, weight?: number): void;
  setParameterValueById?(id: string, value: number, weight?: number): void;
}

function aliasTargets(
  alias: AliasMap | null | undefined,
  param: string,
): { id: string; scale: number }[] {
  const link =
    alias === null || alias === undefined
      ? undefined
      : alias instanceof Map
        ? alias.get(param)
        : (alias as Record<string, AliasEntry | AliasEntry[] | undefined>)[param];
  if (link === undefined || link === null) return [{ id: param, scale: 1 }];
  const entries = Array.isArray(link) ? link : [link];
  const out: { id: string; scale: number }[] = [];
  for (const entry of entries) {
    const ids = Array.isArray(entry.ids) ? entry.ids : [entry.id ?? param];
    for (const id of ids) out.push({ id, scale: entry.scale ?? 1 });
  }
  return out;
}

/**
 * 给状态层做 sink。`alias` 的 `scale` 只作用于 add；multiply / overwrite
 * 用的是倍率或绝对值，乘一个 scale 没有意义。
 */
export function createCubismStanceSink(
  model: CubismModelFullLike,
  { alias = null }: { alias?: AliasMap | null } = {},
): StanceSink {
  const addSink = createCubismSink(model, { alias });
  const sink: StanceSink = { add: addSink };
  if (typeof model.multiplyParameterValueById === 'function') {
    sink.multiply = (param, factor, weight) => {
      for (const { id } of aliasTargets(alias, param)) model.multiplyParameterValueById!(id, factor, weight);
    };
  }
  if (typeof model.setParameterValueById === 'function') {
    sink.set = (param, value, weight) => {
      for (const { id, scale } of aliasTargets(alias, param)) model.setParameterValueById!(id, value * scale, weight);
    };
  }
  return sink;
}

/** Cubism Web SDK 里状态层还会用到的两个方法。 */
export interface CubismWebModelFullLike extends CubismWebModelLike {
  multiplyParameterValueById?(id: unknown, value: number, weight?: number): void;
  setParameterValueById?(id: unknown, value: number, weight?: number): void;
}

/**
 * 给 Cubism Web SDK 做状态层的 sink。
 *
 * 和 `createCubismWebSink` 一样按 `getParameterId(i).isEqual(name)` 解析句柄，
 * 区别是不预先收参数名：表情用的是模型自己的参数（`PARAM_EXP3`、
 * `ParamFaceInkOn`……），调用方事先不知道有哪些。所以这里懒解析——
 * 某个名字第一次用到时扫一遍参数表，之后走缓存，没找到也记住。
 */
export function createCubismWebStanceSink(
  model: CubismWebModelFullLike,
  { alias = null }: { alias?: AliasMap | null } = {},
): StanceSink {
  const handles = new Map<string, unknown | null>();
  const resolve = (name: string): unknown | undefined => {
    if (handles.has(name)) return handles.get(name) ?? undefined;
    const count = model.getParameterCount();
    for (let i = 0; i < count; i++) {
      const id = model.getParameterId(i);
      if (id !== null && id !== undefined && id.isEqual(name)) {
        handles.set(name, id);
        return id;
      }
    }
    handles.set(name, null);
    return undefined;
  };
  const addSink = createCubismSink(
    {
      addParameterValueById: (name: string, value: number) => {
        const id = resolve(name);
        if (id !== undefined) model.addParameterValueById(id, value);
      },
    },
    { alias },
  );
  const sink: StanceSink = { add: addSink };
  if (typeof model.multiplyParameterValueById === 'function') {
    sink.multiply = (param, factor, weight) => {
      for (const { id } of aliasTargets(alias, param)) {
        const handle = resolve(id);
        if (handle !== undefined) model.multiplyParameterValueById!(handle, factor, weight);
      }
    };
  }
  if (typeof model.setParameterValueById === 'function') {
    sink.set = (param, value, weight) => {
      for (const { id, scale } of aliasTargets(alias, param)) {
        const handle = resolve(id);
        if (handle !== undefined) model.setParameterValueById!(handle, value * scale, weight);
      }
    };
  }
  return sink;
}
