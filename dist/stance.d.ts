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
export declare const stanceDefaultInMs = 250;
export declare const stanceDefaultOutMs = 300;
export declare const stanceMaxTransitionMs = 5000;
/** 手写状态允许的值域（add/overwrite 偏移、multiply 倍率）。 */
export declare const stanceMaxValue = 2;
/**
 * 模型自带的 exp3.json 允许的值域。
 * 比手写宽一档：真实模型里有 `add 2`（例如把某个部件推到底才消失），
 * 那是作者写死的值，不需要和模型输出同一个上限。
 */
export declare const expressionMaxValue = 4;
/**
 * 解析一段状态。认不出来返回 null；能认出但个别参数坏掉，就丢掉那几个参数
 * （和形状层一致：不因为一个错参数把整段表情扔掉）。
 */
export declare function parseStance(raw: unknown): Stance | null;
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
/** 一个状态层：同一时刻只有一个当前状态，替换时交叉淡化。 */
export declare class StanceStage {
    private readonly _apply;
    private readonly _now;
    private readonly _onFallback;
    private _current;
    private _leaving;
    constructor({ apply, now, onFallback }: StanceStageOptions);
    /** 当前状态的名字（通常是表情 id）。没有就是 null。 */
    get current(): string | null;
    /** 正在淡出的上一段状态还在不在。 */
    get transitioning(): boolean;
    /**
     * 换成这段状态。旧的那段从当前位置淡出，新的淡入，两段同时走，
     * 所以中途不会先掉回 0 再爬起来。
     */
    set(stance: Stance | null | undefined, nowMs?: number): void;
    /** 淡出到 0。没有当前状态时什么都不做。 */
    clear(nowMs?: number): void;
    /** 立刻抹掉，不做淡出。切角色、打断整段表演时用。 */
    reset(): void;
    /**
     * 每帧调用一次，位置和动作层一样：宿主写完基础参数之后、渲染之前。
     *
     * 换表情只用一个进度：旧状态和新状态在同一个参数上必须只写一次，
     * 否则同一目标会被两段包络叠起来（add 过冲、overwrite 漏出底色）。
     */
    update(nowMs?: number): void;
    /** 进入时是淡入进度，离开时是淡出后的剩余权重。 */
    private _progress;
    private _applyStance;
    private _applyParam;
    /**
     * 两个状态之间按一个进度 w 交叉。共享参数在混合方式相同时先把目标插值，
     * 再只写一次；混合方式不同才退回两段权重叠加。
     */
    private _applyTransition;
    private _applyBetween;
    private _fallback;
}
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
export declare function readParameterNames(cdi3: unknown): Record<string, {
    name: string;
    group: string | null;
}>;
/** 解析一个 exp3.json。认不出来返回空数组。 */
export declare function parseExpressionFile(raw: unknown): ExpressionParam[];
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
export declare function expressionCatalog({ model3, cdi3, files }: CatalogInput): ExpressionEntry[];
/**
 * 把表情表写成人话清单，直接塞进提示词。
 * 一条一行：`face_ink — PARAM_EXP3 (3 ...) = 1`
 */
export declare function describeCatalog(catalog: ExpressionEntry[]): string;
/** 把一个表情变成一段状态；intensity 缩放 add/multiply 的幅度、overwrite 的写入权重。 */
export declare function expressionToStance(entry: ExpressionEntry, intensity?: number): Stance | null;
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
export declare function paramCatalog(cdi3: unknown): ParamCatalog;
/**
 * 参数清单写成人话，按组一行，直接进提示词。
 * `groups` 可以只给表情相关的几组，省 token。
 */
export declare function describeParams(catalog: ParamCatalog, { groups }?: {
    groups?: string[] | null;
}): string;
/** 左右对称参数的另一侧；找不到返回 null。 */
export declare function mirrorId(id: string): string | null;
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
export declare function composeStance(input: ComposeInput, context: ComposeContext): ComposeResult;
