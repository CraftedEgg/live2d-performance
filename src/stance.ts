// 状态层：表情、开关、持续姿态。
//
// 动作层（stage.ts）的每条轨道首尾都归零——那是「演一段就散」。表情不是这种
// 东西：脸要一直黑到下一个表情替换它。所以这一层单独存在，语义是
// 「淡入 → 保持 → 被替换时淡出」。
//
// 三种混合，对应 CubismModel 的三个写参数接口：
//   add       base + v            （exp3.json 里 Blend: "Add"）
//   multiply  base × v            （Blend: "Multiply"）
//   overwrite base×(1-env) + v×env（Blend: "Overwrite"）
// env 是包络 0..1：淡入、保持为 1、淡出回到 0。
//
// 这一层同样不认识任何模型：参数名和混合模式都来自调用方（通常由
// expressionCatalog() 从模型自己的 exp3.json / cdi3.json 读出来）。

/** 混合模式，和 Live2D 表情文件里的 Blend 一一对应。 */
export type StanceBlend = 'add' | 'multiply' | 'overwrite';

/** 一个参数的目标值：add 是偏移，multiply 是倍率，overwrite 是绝对值。 */
export interface StanceParamValue {
  v: number;
  blend?: StanceBlend;
  /**
   * 这个参数自己的权重 0..1，会和淡入淡出包络相乘。默认 1。
   * 给 overwrite 的强度用：只缩放写入权重，不缩放目标值本身。
   */
  weight?: number;
}

export interface StanceInit {
  params: Record<string, number | StanceParamValue>;
  /** 淡入毫秒，默认 250。 */
  in?: number;
  /** 淡出毫秒，默认 300。 */
  out?: number;
  /** 只给人看的标签，比如表情 id。 */
  name?: string;
}

/** 一段状态。 */
export interface Stance {
  params: Record<string, StanceParamValue>;
  in: number;
  out: number;
  name: string | null;
  /** 从另一段状态切换过来时的交叉淡化时长；省略时用 in。 */
  transition?: number;
}

export const stanceDefaultInMs = 250;
export const stanceDefaultOutMs = 300;
export const stanceMaxTransitionMs = 5000;
/** 手写状态允许的值域（add/overwrite 偏移、multiply 倍率）。 */
export const stanceMaxValue = 2;
/**
 * 模型自带的 exp3.json 允许的值域。
 * 比手写宽一档：真实模型里有 `add 2`（例如把某个部件推到底才消失），
 * 那是作者写死的值，不需要和模型输出同一个上限。
 */
export const expressionMaxValue = 4;

function blendOf(raw: unknown): StanceBlend | null {
  if (raw === undefined || raw === null) return 'add';
  // exp3.json 写的是 "Add" / "Multiply" / "Overwrite"；调用方写小写也认。
  const s = String(raw).trim().toLowerCase();
  if (s === 'add') return 'add';
  if (s === 'multiply') return 'multiply';
  if (s === 'overwrite') return 'overwrite';
  return null;
}

function msOf(raw: unknown, fallback: number): number | null {
  if (raw === undefined || raw === null) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > stanceMaxTransitionMs) return null;
  return n;
}

/**
 * 解析一段状态。认不出来返回 null；能认出但个别参数坏掉，就丢掉那几个参数
 * （和形状层一致：不因为一个错参数把整段表情扔掉）。
 */
export function parseStance(raw: unknown): Stance | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const source = obj.params ?? obj.stance ?? obj;
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return null;

  const params: Record<string, StanceParamValue> = {};
  let kept = 0;
  for (const [param, value] of Object.entries(source as Record<string, unknown>)) {
    if (param === 'in' || param === 'out' || param === 'transition' || param === 'name') continue;
    let v: number | null = null;
    let blend: StanceBlend | null = 'add';
    let weight = 1;
    if (typeof value === 'number') {
      v = Number.isFinite(value) ? value : null;
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const entry = value as Record<string, unknown>;
      const n = Number(entry.v);
      v = Number.isFinite(n) ? n : null;
      blend = blendOf(entry.blend);
      if (entry.weight !== undefined) {
        const w = Number(entry.weight);
        weight = Number.isFinite(w) && w >= 0 && w <= 1 ? w : NaN;
      }
    }
    if (v === null || blend === null || !Number.isFinite(weight) || Math.abs(v) > stanceMaxValue) continue;
    const parsed: StanceParamValue = { v };
    if (blend !== 'add') parsed.blend = blend;
    if (weight !== 1) parsed.weight = weight;
    params[param] = parsed;
    kept++;
  }
  if (kept === 0) return null;

  const inMs = msOf(obj.in, stanceDefaultInMs);
  const outMs = msOf(obj.out, stanceDefaultOutMs);
  if (inMs === null || outMs === null) return null;
  let transitionMs: number | undefined;
  if (obj.transition !== undefined) {
    const parsedTransition = msOf(obj.transition, stanceDefaultInMs);
    if (parsedTransition === null) return null;
    transitionMs = parsedTransition;
  }

  return {
    params,
    in: inMs,
    out: outMs,
    name: typeof obj.name === 'string' && obj.name.length > 0 ? obj.name : null,
    ...(transitionMs === undefined ? {} : { transition: transitionMs }),
  };
}

/** 宿主写参数用的三个口子。只有 add 的宿主，另外两个可以省略。 */
export interface StanceSink {
  add(param: string, offset: number): void;
  multiply?(param: string, factor: number, weight: number): void;
  set?(param: string, value: number, weight: number): void;
}

export interface StanceStageOptions {
  apply: StanceSink;
  now?: () => number;
  /** 没有对应接口时的降级记录，只用来诊断。 */
  onFallback?: ((param: string, blend: StanceBlend) => void) | null;
}

function defaultNow(): number {
  const g = globalThis as { performance?: { now?: () => number } };
  return g.performance !== undefined && typeof g.performance.now === 'function'
    ? g.performance.now()
    : Date.now();
}

function smooth(k: number): number {
  const x = k <= 0 ? 0 : k >= 1 ? 1 : k;
  return x * x * (3 - 2 * x);
}

interface Active {
  stance: Stance;
  enterMs: number;
  exitMs: number | null;
}

/** 一个状态层：同一时刻只有一个当前状态，替换时交叉淡化。 */
export class StanceStage {
  private readonly _apply: StanceSink;
  private readonly _now: () => number;
  private readonly _onFallback: ((param: string, blend: StanceBlend) => void) | null;
  private _current: Active | null = null;
  private _leaving: Active | null = null;

  constructor({ apply, now = defaultNow, onFallback = null }: StanceStageOptions) {
    this._apply = apply;
    this._now = now;
    this._onFallback = onFallback;
  }

  /** 当前状态的名字（通常是表情 id）。没有就是 null。 */
  get current(): string | null {
    return this._current === null ? null : this._current.stance.name;
  }

  /** 正在淡出的上一段状态还在不在。 */
  get transitioning(): boolean {
    return this._leaving !== null;
  }

  /**
   * 换成这段状态。旧的那段从当前位置淡出，新的淡入，两段同时走，
   * 所以中途不会先掉回 0 再爬起来。
   */
  set(stance: Stance | null | undefined, nowMs: number = this._now()): void {
    if (stance === null || stance === undefined) {
      this.clear(nowMs);
      return;
    }
    if (this._current !== null) {
      // 上一段如果还在淡入，就从此刻开始按它自己的 out 淡出。
      this._current.exitMs = nowMs;
      this._leaving = this._current;
    }
    this._current = { stance, enterMs: nowMs, exitMs: null };
  }

  /** 淡出到 0。没有当前状态时什么都不做。 */
  clear(nowMs: number = this._now()): void {
    if (this._current === null) return;
    this._current.exitMs = nowMs;
    this._leaving = this._current;
    this._current = null;
  }

  /** 立刻抹掉，不做淡出。切角色、打断整段表演时用。 */
  reset(): void {
    this._current = null;
    this._leaving = null;
  }

  /**
   * 每帧调用一次，位置和动作层一样：宿主写完基础参数之后、渲染之前。
   *
   * 换表情只用一个进度：旧状态和新状态在同一个参数上必须只写一次，
   * 否则同一目标会被两段包络叠起来（add 过冲、overwrite 漏出底色）。
   */
  update(nowMs: number = this._now()): void {
    const leaving = this._leaving;
    const current = this._current;
    if (leaving !== null) {
      if (current !== null) {
        // 从 A 换到 B：优先用 B 的 transition，否则用它的 in 作为交叉淡化时长。
        const duration = current.stance.transition ?? current.stance.in;
        const w = this._progress(current, nowMs, duration);
        this._applyTransition(leaving.stance, current.stance, w);
        if (w >= 1) this._leaving = null;
        return;
      }
      const env = this._progress(leaving, nowMs);
      if (env <= 0) this._leaving = null;
      else this._applyStance(leaving.stance, env);
      return;
    }
    if (current !== null) {
      const env = this._progress(current, nowMs);
      if (env > 0) this._applyStance(current.stance, env);
    }
  }

  /** 进入时是淡入进度，离开时是淡出后的剩余权重。 */
  private _progress(active: Active, nowMs: number, transitionMs?: number): number {
    const { stance, enterMs, exitMs } = active;
    if (exitMs !== null) {
      if (stance.out <= 0) return 0;
      return 1 - smooth((nowMs - exitMs) / stance.out);
    }
    const duration = transitionMs ?? stance.in;
    if (duration <= 0) return 1;
    return smooth((nowMs - enterMs) / duration);
  }

  private _applyStance(stance: Stance, env: number): void {
    for (const [param, value] of Object.entries(stance.params)) {
      this._applyParam(param, value, env);
    }
  }

  private _applyParam(param: string, value: StanceParamValue, weight: number): void {
    const blend = value.blend ?? 'add';
    const w = weight * (value.weight ?? 1);
    if (w <= 0) return;
    if (blend === 'add') {
      if (value.v !== 0) this._apply.add(param, value.v * w);
    } else if (blend === 'multiply') {
      if (typeof this._apply.multiply === 'function') this._apply.multiply(param, value.v, w);
      else this._fallback(param, blend);
    } else if (typeof this._apply.set === 'function') {
      this._apply.set(param, value.v, w);
    } else {
      this._fallback(param, blend);
    }
  }

  /**
   * 两个状态之间按一个进度 w 交叉。共享参数在混合方式相同时先把目标插值，
   * 再只写一次；混合方式不同才退回两段权重叠加。
   */
  private _applyTransition(oldStance: Stance, newStance: Stance, w: number): void {
    const wOld = 1 - w;
    const names = new Set([...Object.keys(oldStance.params), ...Object.keys(newStance.params)]);
    for (const param of names) {
      const oldValue = oldStance.params[param];
      const newValue = newStance.params[param];
      if (oldValue === undefined) {
        this._applyParam(param, newValue, w);
        continue;
      }
      if (newValue === undefined) {
        this._applyParam(param, oldValue, wOld);
        continue;
      }
      const oldBlend = oldValue.blend ?? 'add';
      const newBlend = newValue.blend ?? 'add';
      if (oldBlend !== newBlend) {
        this._applyParam(param, oldValue, wOld);
        this._applyParam(param, newValue, w);
        continue;
      }
      this._applyBetween(param, oldValue, newValue, oldBlend, w);
    }
  }

  private _applyBetween(
    param: string,
    oldValue: StanceParamValue,
    newValue: StanceParamValue,
    blend: StanceBlend,
    w: number,
  ): void {
    const oldWeight = oldValue.weight ?? 1;
    const newWeight = newValue.weight ?? 1;
    if (blend === 'add') {
      // add 没有权重参数，只能把权重折算进偏移量。
      const v = oldValue.v * oldWeight * (1 - w) + newValue.v * newWeight * w;
      if (v !== 0) this._apply.add(param, v);
    } else if (blend === 'multiply') {
      // multiply 带权重，把两边实际生效的倍率先算出来再插值。
      const oldFactor = 1 + (oldValue.v - 1) * oldWeight;
      const newFactor = 1 + (newValue.v - 1) * newWeight;
      const factor = oldFactor * (1 - w) + newFactor * w;
      if (typeof this._apply.multiply === 'function') this._apply.multiply(param, factor, 1);
      else this._fallback(param, blend);
    } else {
      const v = oldValue.v * (1 - w) + newValue.v * w;
      const weight = oldWeight * (1 - w) + newWeight * w;
      if (weight <= 0) return;
      if (typeof this._apply.set === 'function') this._apply.set(param, v, weight);
      else this._fallback(param, blend);
    }
  }

  private _fallback(param: string, blend: StanceBlend): void {
    if (this._onFallback !== null) this._onFallback(param, blend);
  }
}

// ── 从模型文件读表情 ──────────────────────────────────────────────────────

/** exp3.json 里的一条参数。 */
export interface ExpressionParam {
  id: string;
  v: number;
  blend: StanceBlend;
}

/** 一个表情：名字 + 它设了哪些参数。 */
export interface ExpressionEntry {
  id: string;
  /** 模型里给的显示名（model3.json 的 Expressions[].Name），没有就是 id。 */
  name: string;
  params: ExpressionParam[];
  /** 从 cdi3.json 读到的人话参数名，方便给提示词看。 */
  labels: Record<string, string>;
}

/** 参数的显示名和分组，来自 cdi3.json。 */
export function readParameterNames(cdi3: unknown): Record<string, { name: string; group: string | null }> {
  const out: Record<string, { name: string; group: string | null }> = {};
  if (cdi3 === null || typeof cdi3 !== 'object') return out;
  const list = (cdi3 as { Parameters?: unknown }).Parameters;
  if (!Array.isArray(list)) return out;
  for (const raw of list) {
    if (raw === null || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const id = entry.Id;
    if (typeof id !== 'string' || id.length === 0) continue;
    const name = typeof entry.Name === 'string' && entry.Name.length > 0 ? entry.Name : id;
    const group = typeof entry.GroupId === 'string' && entry.GroupId.length > 0 ? entry.GroupId : null;
    out[id] = { name, group };
  }
  return out;
}

/** 解析一个 exp3.json。认不出来返回空数组。 */
export function parseExpressionFile(raw: unknown): ExpressionParam[] {
  if (raw === null || typeof raw !== 'object') return [];
  const list = (raw as { Parameters?: unknown }).Parameters;
  if (!Array.isArray(list)) return [];
  const out: ExpressionParam[] = [];
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    const id = entry.Id;
    const value = Number(entry.Value);
    if (typeof id !== 'string' || id.length === 0) continue;
    if (!Number.isFinite(value) || Math.abs(value) > expressionMaxValue) continue;
    const blend = blendOf(entry.Blend);
    if (blend === null) continue;
    // Cubism 编辑器导出的表情常常把模型的每个参数都列一遍，没设值的写 0。
    // add 0 和 multiply 1 都不改变任何东西，留着只会让提示词变长、让读者以为
    // 它动了这些参数（multiply 0 才是真动作：把眼睛乘成闭着的）。
    if (blend === 'add' && value === 0) continue;
    if (blend === 'multiply' && value === 1) continue;
    out.push({ id, v: value, blend });
  }
  return out;
}

export interface CatalogInput {
  /** model3.json 的内容（取 FileReferences.Expressions[].Name / File）。 */
  model3?: unknown;
  /** cdi3.json 的内容。 */
  cdi3?: unknown;
  /** 文件名 → exp3.json 的内容。键要和 model3.json 里写的 File 对得上。 */
  files: Record<string, unknown>;
}

/**
 * 把模型自带的表达式文件读成一张表。
 *
 * 这一步是整个表情方案的关键：调用方不用手写 emotionMap，模型有什么表情、
 * 每个表情动了哪些参数、这些参数在人话里叫什么，全从文件里来。
 */
export function expressionCatalog({ model3, cdi3, files }: CatalogInput): ExpressionEntry[] {
  const names = readParameterNames(cdi3);
  const declared: { id: string; name: string; file: string }[] = [];
  const refs = model3 === null || model3 === undefined
    ? null
    : (model3 as { FileReferences?: { Expressions?: unknown } }).FileReferences?.Expressions;
  if (Array.isArray(refs)) {
    for (const raw of refs) {
      if (raw === null || typeof raw !== 'object') continue;
      const entry = raw as Record<string, unknown>;
      const file = entry.File;
      if (typeof file !== 'string' || file.length === 0) continue;
      const id = typeof entry.Name === 'string' && entry.Name.length > 0 ? entry.Name : file;
      declared.push({ id, name: id, file });
    }
  }
  if (declared.length === 0) {
    // 没有 model3 声明（或它没写 Expressions）时，退回到 files 里的键。
    for (const file of Object.keys(files)) declared.push({ id: file, name: file, file });
  }

  const out: ExpressionEntry[] = [];
  for (const { id, name, file } of declared) {
    const params = parseExpressionFile(files[file]);
    if (params.length === 0) continue;
    const labels: Record<string, string> = {};
    for (const param of params) {
      const found = names[param.id];
      labels[param.id] = found === undefined ? param.id : found.name;
    }
    out.push({ id, name, params, labels });
  }
  return out;
}

/**
 * 把表情表写成人话清单，直接塞进提示词。
 * 一条一行：`face_ink — PARAM_EXP3 (3 ...) = 1`
 */
export function describeCatalog(catalog: ExpressionEntry[]): string {
  const lines: string[] = [];
  for (const entry of catalog) {
    const parts = entry.params.map((p) => `${p.id} (${entry.labels[p.id] ?? p.id}) ${p.blend} ${p.v}`);
    lines.push(`${entry.id}: ${parts.join(', ')}`);
  }
  return lines.join('\n');
}

/** 把一个表情变成一段状态；intensity 缩放 add/multiply 的幅度、overwrite 的写入权重。 */
export function expressionToStance(entry: ExpressionEntry, intensity = 1): Stance | null {
  const params: Record<string, StanceParamValue> = {};
  const k = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 1;
  for (const param of entry.params) {
    const label = entry.labels[param.id] ?? '';
    if (looksSwitchNames(param.id, label)) {
      // 开关只有 0/1。强度低到 0 时整个效果不生效；只要开着，就给完整的 0/1，
      // 否则会出现半开部件（渲染 bug 的观感）。
      if (param.blend === 'add') {
        params[param.id] = { v: k > 0 ? snapSwitch(param.v) : 0 };
      } else if (param.blend === 'multiply') {
        params[param.id] = { v: k > 0 ? (Math.abs(param.v) >= 0.5 ? 1 : 0) : 1, blend: 'multiply' };
      } else if (k > 0) {
        params[param.id] = { v: snapSwitch(param.v), blend: 'overwrite' };
      } else {
        params[param.id] = { v: snapSwitch(param.v), blend: 'overwrite', weight: 0 };
      }
      continue;
    }
    if (param.blend === 'add') {
      params[param.id] = { v: param.v * k };
    } else if (param.blend === 'multiply') {
      params[param.id] = { v: 1 + (param.v - 1) * k, blend: 'multiply' };
    } else {
      // overwrite 的目标值是绝对值，缩放它会改变含义。强度改成写入权重。
      params[param.id] = k === 1
        ? { v: param.v, blend: 'overwrite' }
        : { v: param.v, blend: 'overwrite', weight: k };
    }
  }
  return {
    params,
    in: stanceDefaultInMs,
    out: stanceDefaultOutMs,
    name: entry.id,
  };
}

// ── 从零设计：基座 + 调制 ────────────────────────────────────────────────
//
// 模型自带的几个表情只是参数空间里的几个点。想让模型设计「模型里没有的
// 表情」，最稳的形态不是让它从零拼二十个参数（它看不见结果），而是
// 「选一个基座 + 调两三个参数」：脸红再强一点、眼睛再闭一点、眉毛再压一点。
//
// 参数清单来自 cdi3.json 的 Parameters / ParameterGroups，里面的 Name 通常
// 就是人话（Blush、Mouth Corner Upward、Eyebrow L_Angle），所以这段清单
// 本身就能当提示词用。

/** 一个可选参数。 */
export interface ParameterInfo {
  id: string;
  /** cdi3.json 的显示名，通常是人话。 */
  name: string;
  /** 组 id，例如 ParamGroupFace。 */
  groupId: string;
  /** 组显示名，例如 Face。 */
  group: string;
}

export interface ParameterGroupInfo {
  id: string;
  name: string;
  ids: string[];
}

/** 一个模型的全部可选参数，按组排好。 */
export interface ParamCatalog {
  parameters: ParameterInfo[];
  groups: ParameterGroupInfo[];
  byId: Map<string, ParameterInfo>;
}

/** 从 cdi3.json 读参数清单（组名优先用 ParameterGroups 里的显示名）。 */
export function paramCatalog(cdi3: unknown): ParamCatalog {
  const groupNames = new Map<string, string>();
  if (cdi3 !== null && typeof cdi3 === 'object') {
    const declared = (cdi3 as { ParameterGroups?: unknown }).ParameterGroups;
    if (Array.isArray(declared)) {
      for (const raw of declared) {
        if (raw === null || typeof raw !== 'object') continue;
        const entry = raw as Record<string, unknown>;
        const id = entry.Id;
        const name = entry.Name;
        if (typeof id === 'string' && typeof name === 'string') groupNames.set(id, name);
      }
    }
  }
  const parameters: ParameterInfo[] = [];
  const groups: ParameterGroupInfo[] = [];
  const byGroup = new Map<string, ParameterGroupInfo>();
  const list = cdi3 !== null && typeof cdi3 === 'object' ? (cdi3 as { Parameters?: unknown }).Parameters : null;
  if (!Array.isArray(list)) return { parameters, groups, byId: new Map() };

  for (const raw of list) {
    if (raw === null || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const id = entry.Id;
    if (typeof id !== 'string' || id.length === 0) continue;
    const groupId = typeof entry.GroupId === 'string' && entry.GroupId.length > 0 ? entry.GroupId : '';
    const name = typeof entry.Name === 'string' && entry.Name.length > 0 ? entry.Name : id;
    const group = groupId === '' ? 'Other' : (groupNames.get(groupId) ?? groupId);
    const info: ParameterInfo = { id, name, groupId, group };
    parameters.push(info);
    let bucket = byGroup.get(groupId);
    if (bucket === undefined) {
      bucket = { id: groupId, name: group, ids: [] };
      byGroup.set(groupId, bucket);
      groups.push(bucket);
    }
    bucket.ids.push(id);
  }
  const byId = new Map(parameters.map((p) => [p.id, p]));
  return { parameters, groups, byId };
}

/**
 * 参数清单写成人话，按组一行，直接进提示词。
 * `groups` 可以只给表情相关的几组，省 token。
 */
export function describeParams(
  catalog: ParamCatalog,
  { groups = null }: { groups?: string[] | null } = {},
): string {
  const wanted = groups === null ? null : new Set(groups.map((g) => g.toLowerCase()));
  const lines: string[] = [];
  for (const group of catalog.groups) {
    if (wanted !== null && !wanted.has(group.id.toLowerCase()) && !wanted.has(group.name.toLowerCase())) {
      continue;
    }
    const parts = group.ids.map((id) => {
      const info = catalog.byId.get(id);
      return info === undefined ? id : `${id} (${info.name})`;
    });
    lines.push(`${group.name}: ${parts.join(', ')}`);
  }
  return lines.join('\n');
}

/** 参数名或显示名看起来像开关（0/1 部件显隐）。 */
function looksSwitchNames(id: string, name: string): boolean {
  if (/^PARAM_EXP\d+$/i.test(id)) return true;
  return /On$|Display|Effect|Toggle/i.test(`${id} ${name}`);
}

/** 开关型参数（0/1），例如 FaceInkOn、Eyes_Effect。 */
function looksSwitch(info: ParameterInfo): boolean {
  return looksSwitchNames(info.id, info.name);
}

/** 把开关的目标吸附到 -1 / 0 / 1，避免半开。 */
function snapSwitch(v: number): number {
  return Math.abs(v) >= 0.5 ? Math.sign(v) : 0;
}

/** 左右对称参数的另一侧；找不到返回 null。 */
export function mirrorId(id: string): string | null {
  const toRight = id.replace(/([A-Za-z_])L([A-Z0-9_])/, '$1R$2');
  if (toRight !== id) return toRight;
  const toLeft = id.replace(/([A-Za-z_])R([A-Z0-9_])/, '$1L$2');
  if (toLeft !== id) return toLeft;
  return null;
}

export interface ComposeInput {
  /** 基座表情的 id（expressionCatalog 里的那条）。可以不给。 */
  base?: string | null;
  /** 在基座上调的参数。数字就是 add 偏移。 */
  tweak?: Record<string, number | StanceParamValue> | null;
  /** 基座的强度，0..1。 */
  intensity?: number;
  in?: number;
  out?: number;
  /** 从上一段状态切换过来时的交叉淡化时长；省略时用 in。 */
  transition?: number;
  name?: string | null;
}

export interface ComposeContext {
  expressions: ExpressionEntry[];
  /** 有它才能查参数是否存在、哪些是开关、怎么镜像。 */
  params?: ParamCatalog | null;
  /** 左右参数自动补齐，默认开。 */
  mirror?: boolean;
}

export interface ComposeResult {
  stance: Stance | null;
  /** 为什么和输入不一样：未知参数、被取整的开关、自动补的镜像。 */
  notes: string[];
}

/**
 * 基座 + 调制 → 一段状态。
 *
 * 同一个参数被 tweak 覆盖（不是叠加）：模型说「眼睛再闭一点」就是设成新值。
 * blend 不同的两条都保留，因为它们写的是不同的东西。
 */
export function composeStance(input: ComposeInput, context: ComposeContext): ComposeResult {
  const notes: string[] = [];
  const params: Record<string, StanceParamValue> = {};
  let name = input.name ?? null;

  const baseId = input.base ?? null;
  if (baseId !== null && baseId !== undefined && baseId !== '') {
    const entry = context.expressions.find((e) => e.id === baseId || e.name === baseId);
    if (entry === undefined) {
      notes.push(`unknown base "${baseId}"`);
    } else {
      const base = expressionToStance(entry, input.intensity ?? 1);
      if (base !== null) {
        Object.assign(params, base.params);
        if (name === null) name = base.name;
      }
    }
  }

  const tweak = parseStance({ params: input.tweak ?? {} });
  const explicit = new Set<string>();
  if (tweak !== null) {
    for (const [id, value] of Object.entries(tweak.params)) {
      const info = context.params?.byId.get(id);
      if (context.params !== undefined && context.params !== null && info === undefined) {
        notes.push(`unknown parameter ${id}`);
        continue;
      }
      explicit.add(id);
      if (info !== undefined && looksSwitch(info) && value.v !== 0 && value.v !== 1) {
        const rounded = snapSwitch(value.v);
        notes.push(`${id} is a switch, ${value.v} -> ${rounded}`);
        params[id] = { v: rounded };
        continue;
      }
      params[id] = value;
    }
  }

  if (context.mirror !== false && context.params !== undefined && context.params !== null) {
    // 只镜像「这次显式改过」的参数。基座自带的左右对本来就是美术配好的，
    // 但如果基座给了右眉 -1、这次只把左眉改成 -0.4，右边必须跟着改，
    // 否则脸是歪的——所以要覆盖基座留下的那一侧。
    for (const id of explicit) {
      const other = mirrorId(id);
      if (other === null || explicit.has(other)) continue;
      if (!context.params.byId.has(other)) continue;
      const value = params[id];
      if (value === undefined) continue;
      params[other] = { ...value };
      notes.push(`${id} mirrored to ${other}`);
    }
  }

  if (Object.keys(params).length === 0) return { stance: null, notes };
  const inMs = input.in ?? stanceDefaultInMs;
  const outMs = input.out ?? stanceDefaultOutMs;
  const transition = input.transition;
  const hasTransition =
    transition !== undefined &&
    Number.isFinite(transition) &&
    transition >= 0 &&
    transition <= stanceMaxTransitionMs;
  return {
    stance: {
      params,
      in: Number.isFinite(inMs) && inMs >= 0 ? inMs : stanceDefaultInMs,
      out: Number.isFinite(outMs) && outMs >= 0 ? outMs : stanceDefaultOutMs,
      name,
      ...(hasTransition ? { transition } : {}),
    },
    notes,
  };
}
