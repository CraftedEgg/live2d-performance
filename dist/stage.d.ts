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
export declare function sampleNative(keys: NativeKey[], t: number): number;
export interface PerformanceStageOptions {
    apply: (param: string, offset: number) => void;
    now?: () => number;
}
/** 一帧一帧播放 performance 命令的舞台。 */
export declare class PerformanceStage {
    private readonly _apply;
    private readonly _now;
    private _beats;
    constructor({ apply, now }: PerformanceStageOptions);
    /** 当前排队的 beat 数（含还没到时间的）。 */
    get activeCount(): number;
    /**
     * 接受一条 performance 命令（CompanionPerformance 的 send 回调直接给这个）。
     * 新的一次表演会替换掉旧的未播完的 beat。
     */
    play(message: StageMessageInput | null | undefined, nowMs?: number): void;
    /**
     * 每帧调用一次：把当前帧的偏移加进模型。必须在宿主写完基础参数之后、
     * 物理/渲染之前调用。
     */
    update(nowMs?: number): void;
    /** 立刻清空所有未播完的 beat。打断、停止、切角色时调用。 */
    stop(): void;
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
export declare function createCubismSink(model: CubismModelLike, { alias }?: {
    alias?: AliasMap | null;
}): (param: string, offset: number) => void;
