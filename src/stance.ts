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
    if (param === 'in' || param === 'out' || param === 'name') continue;
    let v: number | null = null;
    let blend: StanceBlend | null = 'add';
    if (typeof value === 'number') {
      v = Number.isFinite(value) ? value : null;
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const entry = value as Record<string, unknown>;
      const n = Number(entry.v);
      v = Number.isFinite(n) ? n : null;
      blend = blendOf(entry.blend);
    }
    if (v === null || blend === null || Math.abs(v) > stanceMaxValue) continue;
    params[param] = blend === 'add' ? { v } : { v, blend };
    kept++;
  }
  if (kept === 0) return null;

  const inMs = msOf(obj.in, stanceDefaultInMs);
  const outMs = msOf(obj.out, stanceDefaultOutMs);
  if (inMs === null || outMs === null) return null;

  return {
    params,
    in: inMs,
    out: outMs,
    name: typeof obj.name === 'string' && obj.name.length > 0 ? obj.name : null,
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
   */
  update(nowMs: number = this._now()): void {
    const leaving = this._leaving;
    if (leaving !== null) {
      const env = this._envelope(leaving, nowMs);
      if (env <= 0) this._leaving = null;
      else this._applyStance(leaving.stance, env);
    }
    const current = this._current;
    if (current !== null) {
      const env = this._envelope(current, nowMs);
      if (env > 0) this._applyStance(current.stance, env);
    }
  }

  private _envelope(active: Active, nowMs: number): number {
    const { stance, enterMs, exitMs } = active;
    if (exitMs !== null) {
      if (stance.out <= 0) return 0;
      return 1 - smooth((nowMs - exitMs) / stance.out);
    }
    if (stance.in <= 0) return 1;
    return smooth((nowMs - enterMs) / stance.in);
  }

  private _applyStance(stance: Stance, env: number): void {
    for (const [param, { v, blend = 'add' }] of Object.entries(stance.params)) {
      if (blend === 'add') {
        this._apply.add(param, v * env);
      } else if (blend === 'multiply') {
        if (typeof this._apply.multiply === 'function') this._apply.multiply(param, v, env);
        else this._fallback(param, blend);
      } else if (typeof this._apply.set === 'function') {
        this._apply.set(param, v, env);
      } else {
        this._fallback(param, blend);
      }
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

/** 把一个表情变成一段状态；intensity 缩放 add/multiply 的幅度。 */
export function expressionToStance(entry: ExpressionEntry, intensity = 1): Stance | null {
  const params: Record<string, StanceParamValue> = {};
  const k = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 1;
  for (const param of entry.params) {
    if (param.blend === 'add') params[param.id] = { v: param.v * k };
    else if (param.blend === 'multiply') params[param.id] = { v: 1 + (param.v - 1) * k, blend: 'multiply' };
    else params[param.id] = { v: param.v, blend: 'overwrite' };
  }
  return {
    params,
    in: stanceDefaultInMs,
    out: stanceDefaultOutMs,
    name: entry.id,
  };
}
