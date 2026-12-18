// 让模型写一段动作：缓存没命中（或只有近似的一条）时的兜底。
//
// 这一层不直接发 HTTP：宿主给一个 complete({system, user}) 回调，返回模型文本；
// 这里负责把输入包成 <untrusted_line>、从回复里抽出第一个 JSON 对象、交给
// parseShape 校验。校验不过就是不过——半条轨道接上去会在中途跳，整段丢了只是
// 不动，比跳好。
//
// 一次调用约 300 token（改写已有的一条约 80）；命中缓存时一次都不发。

import { unitFraction } from './grammar.js';
import { PerformanceDirectionFailure } from './performance.js';
import { parseShape, shapeToJson } from './shape.js';

/**
 * 给模型的输入。台词和上下文一律 untrusted：只当资料。
 *
 * @param {{semantic:string, intensity:number, line?:string|null,
 *          seed?:import('./shape.js').PerformanceShape|null, similarity?:number}} args
 */
export function buildDirectionInput({ semantic, intensity, line = null, seed = null, similarity = 0 }) {
  const say = line === null || line === undefined ? null : String(line).trim();
  /** @type {Record<string, unknown>} */
  const payload = {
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

/**
 * 从文本里抽出第一个 JSON 对象。模型可能把答案包在解释文字或代码围栏里。
 * @returns {Record<string, unknown>|null}
 */
export function extractFirstJsonObject(text) {
  const s = String(text ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const decoded = JSON.parse(s.slice(start, end + 1));
    return decoded !== null && typeof decoded === 'object' && !Array.isArray(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * 把模型回复解析成形状。失败抛 PerformanceDirectionFailure（原因进表演追踪）。
 * @returns {import('./shape.js').PerformanceShape}
 */
export function parseDirectionResponse(text) {
  const answer = extractFirstJsonObject(text);
  if (answer === null) throw new PerformanceDirectionFailure('no json');
  const shape = parseShape(answer);
  if (shape === null) throw new PerformanceDirectionFailure('shape rejected');
  return shape;
}

/**
 * 问模型要一段动作。
 *
 * @param {{
 *   complete: (request: {system: string, user: string}) => Promise<string>,
 *   direction: string,
 *   semantic: string,
 *   intensity: number,
 *   line?: string|null,
 *   seed?: import('./shape.js').PerformanceShape|null,
 *   similarity?: number,
 * }} args
 * @returns {Promise<import('./shape.js').PerformanceShape>}
 */
export async function requestPerformance({
  complete,
  direction,
  semantic,
  intensity,
  line = null,
  seed = null,
  similarity = 0,
}) {
  const user = buildDirectionInput({ semantic, intensity, line, seed, similarity });
  const text = await complete({ system: direction, user });
  return parseDirectionResponse(text);
}

/**
 * 把 requestPerformance 包成 CompanionPerformance 需要的 director。
 *
 * @param {{
 *   complete: (request: {system: string, user: string}) => Promise<string>,
 *   direction: string,
 * }} args
 * @returns {import('./performance.js').PerformanceDirector}
 */
export function createDirector({ complete, direction }) {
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
