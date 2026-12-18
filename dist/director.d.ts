import { type PerformanceDirector } from './performance.js';
import { type PerformanceShape } from './shape.js';
/** 给模型的输入。台词和上下文一律 untrusted：只当资料。 */
export declare function buildDirectionInput({ semantic, intensity, line, seed, similarity, }: {
    semantic: string;
    intensity: number;
    line?: string | null;
    seed?: PerformanceShape | null;
    similarity?: number;
}): string;
/** 从文本里抽出第一个 JSON 对象。模型可能把答案包在解释文字或代码围栏里。 */
export declare function extractFirstJsonObject(text: string): Record<string, unknown> | null;
/**
 * 把模型回复解析成形状。失败抛 PerformanceDirectionFailure（原因进表演追踪）。
 */
export declare function parseDirectionResponse(text: string): PerformanceShape;
export type CompleteModel = (request: {
    system: string;
    user: string;
}) => Promise<string>;
/** 问模型要一段动作。 */
export declare function requestPerformance({ complete, direction, semantic, intensity, line, seed, similarity, }: {
    complete: CompleteModel;
    direction: string;
    semantic: string;
    intensity: number;
    line?: string | null;
    seed?: PerformanceShape | null;
    similarity?: number;
}): Promise<PerformanceShape>;
/** 把 requestPerformance 包成 CompanionPerformance 需要的 director。 */
export declare function createDirector({ complete, direction, }: {
    complete: CompleteModel;
    direction: string;
}): PerformanceDirector;
