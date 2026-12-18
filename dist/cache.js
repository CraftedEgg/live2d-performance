// 表演缓存：让「模型现编动作」变成一次性开销，之后靠复用和拼接。
//
// 三层检索把模型调用压到只剩没见过的场景：
//   同名语义         → 直接回放，0 token
//   语义够像         → 回放，0 token
//   像但不够         → 把旧曲线交给模型改写，约 80 token
//   全都没有         → 从零生成，约 300 token
//
// 同一语义下留多个变体，按「质量 × 疲劳」挑。没有变体池，她就会只有固定几条
// 动作，复用做得越狠越像机器人——这是这套方案唯一真正的风险。
import { asFiniteDouble, asInt } from './grammar.js';
import { parseShape, shapeToJson } from './shape.js';
/** 语义键相似度到多少算「同一个动作的另一种说法」，直接回放。 */
export const replaySimilarity = 0.6;
/** 到多少算「够接近，值得让模型改写而不是从零写」。 */
export const adaptSimilarity = 0.3;
/** 试用期内用够几次才决定去留。 */
export const probationUses = 3;
/** 试用期负反馈占比超过这个数就淘汰。 */
export const probationFailRate = 0.3;
/** 转正后用够几次开始按负反馈淘汰。 */
export const retireUses = 10;
/** 转正后负反馈占比超过这个数就淘汰。 */
export const retireFailRate = 0.35;
/** 变体池默认上限。 */
export const defaultMaxVariants = 6;
/** 一条变体的状态。新入库先进试用期。 */
export const PerfState = Object.freeze({
    probation: 'probation',
    active: 'active',
    retired: 'retired',
});
/** 一个具体版本的动作。 */
export class PerfVariant {
    id;
    semantic;
    shape;
    state;
    used = 0;
    positive = 0;
    negative = 0;
    lastUsed = null;
    /** 手工调权，默认 1。 */
    weight = 1.0;
    constructor({ id, semantic, shape, state = PerfState.probation }) {
        this.id = id;
        this.semantic = semantic;
        this.shape = shape;
        this.state = state;
    }
}
/** 一个语义键下的全部变体，以及它的使用记录。 */
export class PerfEntry {
    semantic;
    variants = [];
    /** 场景标签的命中次数，例如 confession / apology。 */
    contexts = {};
    /** 紧接着又做了什么。宏挖掘的原料。 */
    followers = {};
    /** 这个语义总共被用到几次（跨变体）。 */
    used = 0;
    constructor(semantic) {
        this.semantic = semantic;
    }
}
/** 一条挖出来的搭配建议。 */
export class PerfMacro {
    first;
    second;
    count;
    confidence;
    constructor({ first, second, count, confidence, }) {
        this.first = first;
        this.second = second;
        this.count = count;
        this.confidence = confidence;
    }
}
/** 缓存命中：回放，0 token。 */
export class PerfReplay {
    variant;
    intensity;
    kind = 'replay';
    constructor(variant, intensity) {
        this.variant = variant;
        this.intensity = intensity;
    }
}
/** 有接近的种子，让模型改写而不是从零写。 */
export class PerfAdapt {
    seed;
    similarity;
    kind = 'adapt';
    constructor(seed, similarity) {
        this.seed = seed;
        this.similarity = similarity;
    }
}
/** 什么都没有，得从零生成。 */
export class PerfMiss {
    kind = 'miss';
}
export class PerformanceCache {
    maxVariantsPerEntry;
    _clock;
    _entries = new Map();
    _nextId = 0;
    constructor({ maxVariantsPerEntry = defaultMaxVariants, clock = () => new Date() } = {}) {
        this.maxVariantsPerEntry = maxVariantsPerEntry;
        this._clock = clock;
    }
    get entryCount() {
        return this._entries.size;
    }
    get entries() {
        return [...this._entries.values()];
    }
    /** 决定这一句该怎么出动作。 */
    resolve(semantic, intensity) {
        const exact = this._entries.get(semantic);
        if (exact !== undefined) {
            const variant = this._pick(exact);
            if (variant !== null)
                return new PerfReplay(variant, intensity);
        }
        let bestSimilarity = 0.0;
        let bestEntry = null;
        for (const entry of this._entries.values()) {
            if (entry === exact)
                continue;
            const similarity = similarityOf(semantic, entry.semantic);
            if (similarity > bestSimilarity) {
                bestSimilarity = similarity;
                bestEntry = entry;
            }
        }
        if (bestEntry !== null && bestSimilarity >= replaySimilarity) {
            const variant = this._pick(bestEntry);
            if (variant !== null)
                return new PerfReplay(variant, intensity);
        }
        if (bestEntry !== null && bestSimilarity >= adaptSimilarity) {
            return new PerfAdapt(this._pick(bestEntry), bestSimilarity);
        }
        return new PerfMiss();
    }
    /** 模型生成了一条新动作，入库。返回的变体要交给 record 才会累计使用。 */
    add(semantic, shape) {
        let entry = this._entries.get(semantic);
        if (entry === undefined) {
            entry = new PerfEntry(semantic);
            this._entries.set(semantic, entry);
        }
        const variant = new PerfVariant({ id: `${semantic}#${this._nextId++}`, semantic, shape });
        entry.variants.push(variant);
        if (entry.variants.length > this.maxVariantsPerEntry) {
            // 池满了淘汰最差的。没有这一步，她的动作会永远是最早那几条。
            const now = this._clock();
            entry.variants.sort((a, b) => this._score(a, now) - this._score(b, now));
            entry.variants.shift();
        }
        return variant;
    }
    /** 记一次使用结果。positive 为 false 时按负反馈累计，够了就淘汰。 */
    record(variant, { positive, context = null }) {
        variant.used++;
        variant.lastUsed = this._clock();
        if (positive) {
            variant.positive++;
        }
        else {
            variant.negative++;
        }
        const entry = this._entries.get(variant.semantic);
        if (entry !== undefined) {
            entry.used++;
            if (context !== null) {
                entry.contexts[context] = (entry.contexts[context] ?? 0) + 1;
            }
        }
        this._promoteOrRetire(variant);
    }
    /** 记一次「做了 first，紧接着又做了 second」。宏挖掘靠这个。 */
    recordSequence(first, second) {
        const entry = this._entries.get(first);
        if (entry === undefined)
            return;
        entry.followers[second] = (entry.followers[second] ?? 0) + 1;
    }
    /** 从跟随记录里挖稳定的搭配。挖出来的是候选，合不合成一个宏要人过一眼。 */
    mineMacros({ minSupport = 12, minConfidence = 0.45 } = {}) {
        const found = [];
        for (const entry of this._entries.values()) {
            if (entry.used < minSupport)
                continue;
            for (const [follower, count] of Object.entries(entry.followers)) {
                if (count < minSupport)
                    continue;
                const confidence = count / entry.used;
                if (confidence < minConfidence)
                    continue;
                found.push(new PerfMacro({ first: entry.semantic, second: follower, count, confidence }));
            }
        }
        found.sort((a, b) => b.confidence - a.confidence);
        return found;
    }
    /** 清掉淘汰掉的变体。没有变体的条目一起清掉。 */
    prune() {
        for (const entry of [...this._entries.values()]) {
            entry.variants = entry.variants.filter((variant) => variant.state !== PerfState.retired);
            if (entry.variants.length === 0)
                this._entries.delete(entry.semantic);
        }
    }
    toJson() {
        return {
            v: 1,
            nextId: this._nextId,
            entries: [...this._entries.values()].map((entry) => ({
                semantic: entry.semantic,
                used: entry.used,
                contexts: entry.contexts,
                followers: entry.followers,
                variants: entry.variants.map((variant) => ({
                    id: variant.id,
                    state: variant.state,
                    used: variant.used,
                    positive: variant.positive,
                    negative: variant.negative,
                    lastUsed: variant.lastUsed === null ? null : variant.lastUsed.toISOString(),
                    weight: variant.weight,
                    shape: shapeToJson(variant.shape),
                })),
            })),
        };
    }
    /** 读回来。认不出的条目跳过，不整份作废。 */
    static fromJson(raw, { maxVariantsPerEntry = defaultMaxVariants, clock = () => new Date() } = {}) {
        const cache = new PerformanceCache({ maxVariantsPerEntry, clock });
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
            return cache;
        const obj = raw;
        cache._nextId = asInt(obj.nextId) ?? 0;
        const rawEntries = obj.entries;
        if (!Array.isArray(rawEntries))
            return cache;
        for (const item of rawEntries) {
            if (item === null || typeof item !== 'object' || Array.isArray(item))
                continue;
            const entryRaw = item;
            const semantic = entryRaw.semantic;
            if (typeof semantic !== 'string' || semantic.length === 0)
                continue;
            const entry = new PerfEntry(semantic);
            entry.used = asInt(entryRaw.used) ?? 0;
            readCounts(entryRaw.contexts, entry.contexts);
            readCounts(entryRaw.followers, entry.followers);
            const rawVariants = entryRaw.variants;
            if (Array.isArray(rawVariants)) {
                for (const rawVariant of rawVariants) {
                    if (rawVariant === null || typeof rawVariant !== 'object' || Array.isArray(rawVariant))
                        continue;
                    const variantRaw = rawVariant;
                    const shape = parseShape(variantRaw.shape);
                    if (shape === null)
                        continue;
                    const id = variantRaw.id;
                    const variant = new PerfVariant({
                        id: typeof id === 'string' ? id : `${semantic}#${cache._nextId++}`,
                        semantic,
                        shape,
                        state: parseState(variantRaw.state),
                    });
                    variant.used = asInt(variantRaw.used) ?? 0;
                    variant.positive = asInt(variantRaw.positive) ?? 0;
                    variant.negative = asInt(variantRaw.negative) ?? 0;
                    variant.weight = asFiniteDouble(variantRaw.weight) ?? 1.0;
                    const lastUsed = variantRaw.lastUsed;
                    if (typeof lastUsed === 'string') {
                        const parsed = new Date(lastUsed);
                        if (!Number.isNaN(parsed.getTime()))
                            variant.lastUsed = parsed;
                    }
                    entry.variants.push(variant);
                }
            }
            if (entry.variants.length > 0)
                cache._entries.set(semantic, entry);
        }
        return cache;
    }
    _pick(entry) {
        const now = this._clock();
        let best = null;
        let bestScore = -1.0;
        for (const variant of entry.variants) {
            if (variant.state === PerfState.retired)
                continue;
            const score = this._score(variant, now);
            if (score > bestScore) {
                bestScore = score;
                best = variant;
            }
        }
        return best;
    }
    /**
     * 挑变体的分数：质量 × 疲劳 × 权重。
     *
     * 疲劳项是防重复的关键：刚用过的降到 0.15，24 小时线性恢复。
     */
    _score(variant, now) {
        const quality = (variant.positive + 1) / (variant.positive + variant.negative + 2);
        let fatigue = 1.0;
        if (variant.lastUsed !== null) {
            const minutes = (now.getTime() - variant.lastUsed.getTime()) / 60000;
            fatigue = Math.min(1.0, Math.max(0.15, minutes / (24 * 60)));
        }
        return variant.weight * quality * fatigue;
    }
    _promoteOrRetire(variant) {
        const negativeRate = variant.used === 0 ? 0.0 : variant.negative / variant.used;
        if (variant.state === PerfState.probation) {
            if (variant.used < probationUses)
                return;
            variant.state = negativeRate > probationFailRate ? PerfState.retired : PerfState.active;
            return;
        }
        if (variant.state === PerfState.active &&
            variant.used >= retireUses &&
            negativeRate > retireFailRate) {
            variant.state = PerfState.retired;
        }
    }
}
function readCounts(raw, into) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
        return;
    for (const [key, value] of Object.entries(raw)) {
        const count = asInt(value);
        if (count !== null)
            into[key] = count;
    }
}
function parseState(raw) {
    for (const state of Object.values(PerfState)) {
        if (state === raw)
            return state;
    }
    return PerfState.probation;
}
/** 语义键的相似度：词集合的 Jaccard。以后接真 embedding 只换这一个函数。 */
export function similarityOf(a, b) {
    if (a === b)
        return 1.0;
    const first = wordsOf(a);
    const second = wordsOf(b);
    if (first.size === 0 || second.size === 0)
        return 0.0;
    let intersection = 0;
    for (const word of first)
        if (second.has(word))
            intersection++;
    const union = first.size + second.size - intersection;
    return intersection / union;
}
function wordsOf(value) {
    return new Set(String(value ?? '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length > 0));
}
