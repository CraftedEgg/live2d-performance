// 表演形状：模型写出来的曲线，和把它落到参数上的规则。
//
// 形状（归一化）和幅度（原生单位）分开存，是一条缓存曲线覆盖整个强度连续统的
// 前提：intensity 0.6 和 1.0 共用同一条曲线，只是幅度不同。
//
// 单条轨道整条通过或整条丢弃；一条都不剩，整段才不播。
//
// 逐条丢不会让别的轨道跳：每条轨道都要求首尾归零，少一条剩下的仍然是
// neutral→neutral 的完整脉冲。
import { asFiniteDouble, asInt, dominantShare, edgeTimeEpsilon, maxActionMs, maxDelta, maxDeltaPerSecond, maxDominantParams, maxKeyframes, mechanicalKeyframes, minActionMs, minKeyframes, minRiseReturnRatio, neutralEpsilon, standardParams, unitFraction, } from './grammar.js';
/** 一个归一化关键帧：时间 0–1，偏移量 -1–1。 */
export class Keyframe {
    t;
    v;
    constructor(t, v) {
        this.t = t;
        this.v = v;
    }
}
/** 一段表演的形状。 */
export class PerformanceShape {
    ms;
    tracks;
    amp;
    constructor({ ms, tracks, amp }) {
        this.ms = ms;
        this.tracks = tracks;
        this.amp = amp;
    }
}
function isPlainObject(raw) {
    return raw !== null && typeof raw === 'object' && !Array.isArray(raw);
}
/** 解析模型输出或缓存里存的形状。认不出来返回 null。 */
export function parseShape(raw) {
    if (!isPlainObject(raw))
        return null;
    const ms = asInt(raw.ms);
    if (ms === null || ms < minActionMs || ms > maxActionMs)
        return null;
    const tracksRaw = raw.tracks;
    if (!isPlainObject(tracksRaw))
        return null;
    const ampRaw = raw.amp;
    const ampMap = isPlainObject(ampRaw) ? ampRaw : null;
    const tracks = {};
    const amp = {};
    for (const [name, value] of Object.entries(tracksRaw)) {
        // 只认标准参数：模型编出来的名字进不了舞台。
        if (!Object.prototype.hasOwnProperty.call(standardParams, name))
            continue;
        const keys = parseKeys(value);
        if (keys === null)
            continue;
        const amplitude = parseAmp(name, ampMap === null ? undefined : ampMap[name]);
        if (amplitude === null)
            continue;
        tracks[name] = keys;
        amp[name] = amplitude;
    }
    if (Object.keys(tracks).length === 0)
        return null;
    return new PerformanceShape({ ms, tracks, amp });
}
/** 展开成舞台能播的轨道。 */
export function instantiate(shape, intensity) {
    const k = unitFraction(intensity);
    const out = {};
    for (const [name, keys] of Object.entries(shape.tracks)) {
        out[name] = keys.map((key) => [key.t, key.v * shape.amp[name] * k]);
    }
    return out;
}
/**
 * 按这个强度播，最短需要多少毫秒才不超速。
 * 闭式解：一段轨道从 t0 到 t1、偏移 dv 原生单位，要在 dt=(t1-t0)×ms 内完成
 * 且速度不超过 rate，解得 ms ≥ dv×1000/(rate×(t1-t0))。取所有段最大值。
 */
export function requiredMsForSlew(shape, intensity) {
    const k = unitFraction(intensity);
    let need = minActionMs;
    for (const [name, keys] of Object.entries(shape.tracks)) {
        const rate = maxDeltaPerSecond[name];
        if (rate === undefined)
            continue;
        const amplitude = shape.amp[name] * k;
        if (amplitude <= 0)
            continue;
        for (let i = 1; i < keys.length; i++) {
            const span = keys[i].t - keys[i - 1].t;
            if (span <= 0)
                continue;
            const delta = Math.abs(keys[i].v - keys[i - 1].v) * amplitude;
            const segment = (delta * 1000) / (rate * span);
            if (segment > need)
                need = segment;
        }
    }
    return Math.ceil(need);
}
/**
 * 把形状修到「按这个强度播不超速」：先拉长时长，拉满还不行就压幅度。
 * 压幅度比继续拉时长好：一段三秒的缓慢偏头看着发呆，一段短促的小偏头看着正常。
 */
export function fitToSlew(shape, intensity) {
    const need = requiredMsForSlew(shape, intensity);
    if (need <= shape.ms)
        return shape;
    if (need <= maxActionMs) {
        return new PerformanceShape({ ms: need, tracks: shape.tracks, amp: shape.amp });
    }
    const shrink = maxActionMs / need;
    const amp = {};
    for (const [name, value] of Object.entries(shape.amp))
        amp[name] = value * shrink;
    return new PerformanceShape({ ms: maxActionMs, tracks: shape.tracks, amp });
}
/** 曲线在 t（0–1）处的偏移量，smoothstep 插值。 */
export function sampleTrack(keys, t) {
    for (let i = 1; i < keys.length; i++) {
        if (t <= keys[i].t) {
            const span = keys[i].t - keys[i - 1].t;
            const k = span === 0 ? 1.0 : (t - keys[i - 1].t) / span;
            const smooth = k * k * (3 - 2 * k);
            return keys[i - 1].v + (keys[i].v - keys[i - 1].v) * smooth;
        }
    }
    return keys[keys.length - 1].v;
}
/**
 * 把一段形状摊到 ms 长，幅度按 1/√倍数 收一点。
 *
 * 关键帧的 t 是归一化的，所以只改 ms 就等于把整条时间轴等比拉长，一条轨道
 * 都不用重写，首尾仍然贴着 0 和 1。拉长让斜率变小、收幅度让位移变小，两边
 * 都在限幅的安全一侧，所以这个函数不需要再过一次 fitToSlew。
 */
export function stretchTo(shape, ms) {
    if (ms <= shape.ms)
        return shape;
    const soften = 1 / Math.sqrt(ms / shape.ms);
    const amp = {};
    for (const [name, value] of Object.entries(shape.amp))
        amp[name] = value * soften;
    return new PerformanceShape({ ms, tracks: shape.tracks, amp });
}
// ── 句末微拍素材 ──────────────────────────────────────────────────────────
const SPEAKING_TICKS = [
    // 挑一下眉：说到一半的停顿。
    {
        ms: 620,
        tracks: {
            ParamBrowLY: [
                [0, 0],
                [0.3, 0.22],
                [1, 0],
            ],
            ParamBrowRY: [
                [0, 0],
                [0.32, 0.2],
                [1, 0],
            ],
        },
        amp: { ParamBrowLY: 0.5, ParamBrowRY: 0.5 },
    },
    // 视线挪一下：想词的时候人不会一直钉着你。
    {
        ms: 900,
        tracks: {
            ParamEyeBallX: [
                [0, 0],
                [0.34, -0.28],
                [0.7, -0.24],
                [1, 0],
            ],
        },
        amp: { ParamEyeBallX: 0.34 },
    },
    // 很轻的一个点头：句子断了，她也点一下。
    {
        ms: 540,
        tracks: {
            ParamAngleY: [
                [0, 0],
                [0.28, -0.12],
                [1, 0],
            ],
        },
        amp: { ParamAngleY: 9.0 },
    },
    // 咽一下：紧张或者在想措辞。
    {
        ms: 700,
        tracks: {
            ParamMouthOpenY: [
                [0, 0],
                [0.26, 0.16],
                [0.4, 0.02],
                [1, 0],
            ],
        },
        amp: { ParamMouthOpenY: 0.22 },
    },
];
/** 句末的一小拍：台词还在说、主要动作已经演完时补的那一下。 */
export const speakingTickShapes = SPEAKING_TICKS.map(parseShape).filter((s) => s !== null);
// ── 软规则诊断 ────────────────────────────────────────────────────────────
/**
 * 这条形状哪里不像人。空表示没意见。
 *
 * 只诊断、不修改。只对模型现写的形状体检；缓存里的那条每次回放都会重复同一条
 * 意见，反而把真正的诊断挤出追踪的 32 条。
 *
 * 「同时明显动」按时间采样数同一刻有几个参数过阈值，不是数全片有多少条轨道
 * 曾经达到过——错峰的动作本来就会在不同时刻各自明显。
 *
 * 「收势比起手快」从峰值前最后一个中性帧算到峰值，再从峰值平台末端算到第一次
 * 回到中性。
 *
 * @returns 最多两条
 */
export function performanceWarnings(shape, intensity) {
    const level = unitFraction(intensity);
    const warnings = [];
    // 同时明显动的参数：采样整条时间线，取同一刻最多的那一个。
    let mostAtOnce = 0;
    const samples = 100;
    for (let s = 0; s <= samples; s++) {
        const t = s / samples;
        let moving = 0;
        for (const [name, keys] of Object.entries(shape.tracks)) {
            const ceiling = maxDelta[name];
            const amp = shape.amp[name];
            if (ceiling === undefined || ceiling <= 0 || amp === undefined)
                continue;
            const offset = sampleTrack(keys, t) * amp * level;
            if (Math.abs(offset) >= ceiling * dominantShare)
                moving++;
        }
        if (moving > mostAtOnce)
            mostAtOnce = moving;
    }
    if (mostAtOnce > maxDominantParams)
        warnings.push(`${mostAtOnce} params moving together`);
    // 收势比起手快：出去用 0.3、回来用 0.1，看着像被弹回来。数有几条轨这样。
    let fastReturns = 0;
    for (const keys of Object.values(shape.tracks)) {
        if (keys.length < 3)
            continue;
        let peakIndex = 0;
        let peak = 0.0;
        for (let i = 0; i < keys.length; i++) {
            if (Math.abs(keys[i].v) > peak) {
                peak = Math.abs(keys[i].v);
                peakIndex = i;
            }
        }
        if (peak <= neutralEpsilon)
            continue;
        let peakEnd = peakIndex;
        while (peakEnd + 1 < keys.length && Math.abs(keys[peakEnd + 1].v) >= peak * 0.98) {
            peakEnd++;
        }
        let riseStart = 0;
        for (let i = peakIndex - 1; i >= 0; i--) {
            if (Math.abs(keys[i].v) <= neutralEpsilon) {
                riseStart = i;
                break;
            }
        }
        let fallEnd = keys.length - 1;
        for (let i = peakEnd + 1; i < keys.length; i++) {
            if (Math.abs(keys[i].v) <= neutralEpsilon) {
                fallEnd = i;
                break;
            }
        }
        const rise = keys[peakIndex].t - keys[riseStart].t;
        const fall = keys[fallEnd].t - keys[peakEnd].t;
        if (rise > 0 && fall < rise * minRiseReturnRatio)
            fastReturns++;
    }
    if (fastReturns > 0) {
        warnings.push(fastReturns === 1 ? 'return faster than rise' : `return faster than rise x${fastReturns}`);
    }
    // 两帧直上直下。
    if (Object.values(shape.tracks).some((keys) => keys.length < mechanicalKeyframes)) {
        warnings.push('flat track');
    }
    return warnings.slice(0, 2);
}
/** 存缓存用。和 parseShape 认的是同一个格式，往返无损。 */
export function shapeToJson(shape) {
    const tracks = {};
    for (const [name, keys] of Object.entries(shape.tracks)) {
        tracks[name] = keys.map((key) => [key.t, key.v]);
    }
    return { ms: shape.ms, tracks, amp: { ...shape.amp } };
}
function parseKeys(raw) {
    if (!Array.isArray(raw))
        return null;
    if (raw.length < minKeyframes || raw.length > maxKeyframes)
        return null;
    const keys = [];
    let previousT = -1.0;
    for (const item of raw) {
        if (!Array.isArray(item) || item.length !== 2)
            return null;
        const t = asFiniteDouble(item[0]);
        const v = asFiniteDouble(item[1]);
        if (t === null || v === null)
            return null;
        if (t < previousT || t < 0 || t > 1)
            return null;
        if (v < -1 || v > 1)
            return null;
        previousT = t;
        keys.push(new Keyframe(t, v));
    }
    // 首尾贴边。这是「任意两条轨道都能拼」的前提，不是格式洁癖。
    if (keys[0].t > edgeTimeEpsilon || keys[keys.length - 1].t < 1 - edgeTimeEpsilon)
        return null;
    if (Math.abs(keys[0].v) > neutralEpsilon || Math.abs(keys[keys.length - 1].v) > neutralEpsilon) {
        return null;
    }
    return keys;
}
function parseAmp(name, raw) {
    const ceiling = maxDelta[name];
    if (ceiling === undefined)
        return null;
    // 没写幅度就按满幅。模型漏一个字段不该让整条轨道作废。
    if (raw === undefined || raw === null)
        return ceiling;
    const value = asFiniteDouble(raw);
    if (value === null || value <= 0)
        return null;
    return Math.min(value, ceiling);
}
