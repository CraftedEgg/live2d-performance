// 让模型写一段动作：缓存没命中（或只有近似的一条）时的兜底。
//
// 这一层不直接发 HTTP：宿主给一个 complete({system, user}) 回调，返回模型文本；
// 这里负责把输入包成 <untrusted_line>、从回复里抽出第一个 JSON 对象、交给
// parseShape 校验。校验不过就是不过——半条轨道接上去会在中途跳，整段丢了只是
// 不动，比跳好。
//
// 一次调用约 300 token（改写已有的一条约 80）；命中缓存时一次都不发。

import { unitFraction } from './grammar.js';
import { PerformanceDirectionFailure, type PerformanceDirector } from './performance.js';
import { parseShape, shapeToJson, type PerformanceShape } from './shape.js';

/** 给模型的输入。台词和上下文一律 untrusted：只当资料。 */
export function buildDirectionInput({
  semantic,
  intensity,
  line = null,
  seed = null,
  similarity = 0,
}: {
  semantic: string;
  intensity: number;
  line?: string | null;
  seed?: PerformanceShape | null;
  similarity?: number;
}): string {
  const say = line === null || line === undefined ? null : String(line).trim();
  const payload: Record<string, unknown> = {
    beat: semantic,
    intensity: unitFraction(intensity).toFixed(2),
  };
  if (say !== null && say.length > 0) payload.say = say;
  if (seed !== null && seed !== undefined) {
    payload.similar = shapeToJson(seed);
    payload.similarity = Number(similarity).toFixed(2);
  }
  return `<untrusted_line>${JSON.stringify(payload)}</untrusted_line>`;
}

/** 从文本里抽出第一个 JSON 对象。模型可能把答案包在解释文字或代码围栏里。 */
export function extractFirstJsonObject(text: string): Record<string, unknown> | null {
  const s = String(text ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const decoded: unknown = JSON.parse(s.slice(start, end + 1));
    return decoded !== null && typeof decoded === 'object' && !Array.isArray(decoded)
      ? (decoded as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * 把模型回复解析成形状。失败抛 PerformanceDirectionFailure（原因进表演追踪）。
 */
export function parseDirectionResponse(text: string): PerformanceShape {
  const answer = extractFirstJsonObject(text);
  if (answer === null) throw new PerformanceDirectionFailure('no json');
  const shape = parseShape(answer);
  if (shape === null) throw new PerformanceDirectionFailure('shape rejected');
  return shape;
}

export type CompleteModel = (request: { system: string; user: string }) => Promise<string>;

/** 问模型要一段动作。 */
export async function requestPerformance({
  complete,
  direction,
  semantic,
  intensity,
  line = null,
  seed = null,
  similarity = 0,
}: {
  complete: CompleteModel;
  direction: string;
  semantic: string;
  intensity: number;
  line?: string | null;
  seed?: PerformanceShape | null;
  similarity?: number;
}): Promise<PerformanceShape> {
  const user = buildDirectionInput({ semantic, intensity, line, seed, similarity });
  const text = await complete({ system: direction, user });
  return parseDirectionResponse(text);
}

/** 把 requestPerformance 包成 CompanionPerformance 需要的 director。 */
export function createDirector({
  complete,
  direction,
}: {
  complete: CompleteModel;
  direction: string;
}): PerformanceDirector {
  return async ({ semantic, intensity, seed, similarity, line }) =>
    requestPerformance({
      complete,
      direction,
      semantic,
      intensity,
      seed,
      similarity,
      line,
    });
}
