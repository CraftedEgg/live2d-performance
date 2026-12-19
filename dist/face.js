// 表情规格：给 LLM / 宿主用的高层入口。
//
// stance.ts 管「参数怎么混、怎么淡」；这一层管「一份 LLM 能写的表情描述」：
//   - 省略 base = 从中性开始（绝对快照，不在当前表情上叠补丁）
//   - 选模型自带表情作基座，再用少量参数微调
//   - intensity / 淡入淡出 / 切换时长 / 开关吸附 / 左右镜像继续沿用 stance 的规则
//
// 另外提供两类提示词工具：精简表情菜单、过滤后的可调参数菜单；以及可选的
// 情绪表情册（情绪词 → FaceSpec），让不同宿主用同一套固定词汇。
import { composeStance, describeParams, stanceMaxTransitionMs, } from './stance.js';
/** 固定的情绪词汇；和其它层面共用的语义标签。 */
export const faceMoods = Object.freeze([
    'calm',
    'happy',
    'shy',
    'sad',
    'angry',
    'surprised',
    'confused',
    'smug',
    'sleepy',
    'worried',
    'dizzy',
]);
function parseTiming(raw) {
    if (raw === undefined)
        return undefined;
    if (raw === null || raw === '')
        return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > stanceMaxTransitionMs)
        return null;
    return n;
}
/**
 * 解析一份表情规格。格式错误或字段类型不对返回 null；
 * 未知参数等语义问题留给 resolveFaceSpec / composeStance 记 notes。
 */
export function parseFaceSpec(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
        return null;
    const obj = raw;
    let saw = false;
    const spec = { base: null, tweak: {}, intensity: 1, name: null };
    if ('base' in obj) {
        saw = true;
        const base = obj.base;
        if (base === null || base === undefined) {
            spec.base = null;
        }
        else if (typeof base === 'string') {
            const text = base.trim();
            spec.base = text === '' || text.toLowerCase() === 'neutral' ? null : text;
        }
        else {
            return null;
        }
    }
    if ('tweak' in obj) {
        saw = true;
        const tweak = obj.tweak;
        if (tweak === null || tweak === undefined) {
            spec.tweak = {};
        }
        else if (typeof tweak === 'object' && !Array.isArray(tweak)) {
            spec.tweak = { ...tweak };
        }
        else {
            return null;
        }
    }
    if ('intensity' in obj) {
        saw = true;
        const intensity = obj.intensity;
        if (intensity === null || intensity === undefined)
            return null;
        const n = Number(intensity);
        if (!Number.isFinite(n))
            return null;
        spec.intensity = n <= 0 ? 0 : n >= 1 ? 1 : n;
    }
    for (const key of ['in', 'out', 'transition']) {
        if (!(key in obj))
            continue;
        saw = true;
        const timing = parseTiming(obj[key]);
        if (timing === null)
            return null;
        if (timing !== undefined)
            spec[key] = timing;
    }
    if ('name' in obj) {
        saw = true;
        const name = obj.name;
        if (name === null || name === undefined) {
            spec.name = null;
        }
        else if (typeof name === 'string') {
            spec.name = name.trim() === '' ? null : name.trim();
        }
        else {
            return null;
        }
    }
    return saw ? spec : null;
}
function lookupRecipe(book, mood) {
    if (Object.prototype.hasOwnProperty.call(book, mood))
        return book[mood];
    const lower = mood.toLowerCase();
    for (const key of Object.keys(book)) {
        if (key.toLowerCase() === lower)
            return book[key];
    }
    return undefined;
}
function neutralResolution(notes = []) {
    return { ok: true, neutral: true, stance: null, notes };
}
function rejectedResolution(note) {
    return { ok: false, neutral: false, stance: null, notes: [note] };
}
/**
 * 把 LLM/宿主给的输入（情绪词、表情 id、FaceSpec 对象）解析成可落地的状态。
 * 字符串先查 context.book，没命中就当模型表情 id；'neutral' 永远表示回中性。
 */
export function resolveFaceSpec(input, context) {
    let raw = input;
    if (typeof raw === 'string') {
        const text = raw.trim();
        if (text === '')
            return rejectedResolution('empty face spec');
        if (text.toLowerCase() === 'neutral')
            return neutralResolution();
        const recipe = context.book ? lookupRecipe(context.book, text) : undefined;
        if (recipe !== undefined) {
            if (recipe === null)
                return neutralResolution();
            raw = typeof recipe === 'string' ? { base: recipe } : recipe;
        }
        else {
            raw = { base: text };
        }
    }
    const spec = parseFaceSpec(raw);
    if (spec === null)
        return rejectedResolution('invalid face spec');
    const base = spec.base ?? null;
    const tweak = spec.tweak ?? {};
    if (base === null && Object.keys(tweak).length === 0)
        return neutralResolution();
    const result = composeStance({
        base,
        tweak,
        intensity: spec.intensity ?? 1,
        ...(spec.in === undefined ? {} : { in: spec.in }),
        ...(spec.out === undefined ? {} : { out: spec.out }),
        ...(spec.transition === undefined ? {} : { transition: spec.transition }),
        name: spec.name ?? null,
    }, context);
    return {
        ok: true,
        neutral: false,
        stance: result.stance,
        notes: result.notes,
    };
}
/** 解析并直接落到舞台：有 stance 就 set，明确回中性就 clear。 */
export function applyFaceSpec(stage, input, context, nowMs) {
    const result = resolveFaceSpec(input, context);
    if (result.stance !== null)
        stage.set(result.stance, nowMs);
    else if (result.neutral)
        stage.clear(nowMs);
    return result;
}
/** 精简表情菜单：一行一个 `id — 名称 [标签]`，选中后再用 describeCatalog 看参数。 */
export function describeExpressionMenu(catalog, options = {}) {
    const tags = options.tags ?? null;
    const lines = [];
    for (const entry of catalog) {
        const label = entry.name !== '' && entry.name !== entry.id ? `${entry.id} — ${entry.name}` : entry.id;
        const list = tags === null ? undefined : (tags[entry.id] ?? tags[entry.name]);
        lines.push(list !== undefined && list.length > 0 ? `${label} [${list.join(', ')}]` : label);
    }
    return lines.join('\n');
}
export const defaultTweakGroups = Object.freeze(['Face', 'Eyes', 'Brows', 'Mouth']);
/** 默认排除的通道：头身角度、呼吸、视线、眼睛开合、口型开合、颈部/头部/躯干。 */
const nonTweakPatterns = [
    /^Param(?:Angle|BodyAngle)[XYZ]?$/i,
    /^ParamBreath$/i,
    /^ParamEyeBall/i,
    /^ParamEye[LR]?Open$/i,
    /^ParamMouthOpenY?$/i,
    /^Param(?:Neck|Head|Torso)(?:Angle)?[XYZ]?$/i,
];
/**
 * 用来识别「五官组」的核心参数。模型的自定义分组名常常是本地化的（例如「五官组」），
 * 只靠英文组名会得到空菜单，所以默认模式也认包含这些参数的组。
 */
const faceCorePatterns = [
    /^Param(?:Cheek|Face|Brow)/i,
    /^ParamEye[LR]?(?:Smile|Form|Puff|Anger|Sorrow|Shy|Effect|Open)/i,
    /^ParamMouth(?:Form|X|Open|Up|Down|Corner)/i,
    /^PARAM_EXP\d+$/i,
];
function isFaceCore(info) {
    return faceCorePatterns.some((pattern) => pattern.test(info.id));
}
function isTweakable(info, excluded) {
    if (excluded.has(info.id.toLowerCase()))
        return false;
    return !nonTweakPatterns.some((pattern) => pattern.test(info.id));
}
/**
 * 给 LLM 现场调表情用的参数子集：只保留脸部相关组，并去掉会与表演层、
 * 自动眨眼/视线、唇同步抢通道的参数。
 */
export function tweakParamCatalog(catalog, options = {}) {
    const wanted = options.groups === undefined
        ? new Set(defaultTweakGroups.map((group) => group.toLowerCase()))
        : options.groups === null
            ? null
            : new Set(options.groups.map((group) => group.toLowerCase()));
    const excluded = new Set((options.exclude ?? []).map((id) => id.toLowerCase()));
    const parameters = [];
    const groups = [];
    for (const group of catalog.groups) {
        let selected = wanted === null;
        if (!selected && wanted !== null) {
            selected = wanted.has(group.id.toLowerCase()) || wanted.has(group.name.toLowerCase());
        }
        if (!selected && options.groups === undefined) {
            // 本地化组名的模型：组里只要有核心五官参数，就默认当五官组处理。
            selected = group.ids.some((id) => {
                const info = catalog.byId.get(id);
                return info !== undefined && isFaceCore(info);
            });
        }
        if (!selected)
            continue;
        const ids = [];
        for (const id of group.ids) {
            const info = catalog.byId.get(id);
            if (info === undefined || !isTweakable(info, excluded))
                continue;
            ids.push(id);
            parameters.push(info);
        }
        if (ids.length > 0)
            groups.push({ id: group.id, name: group.name, ids });
    }
    return { parameters, groups, byId: new Map(parameters.map((parameter) => [parameter.id, parameter])) };
}
/** 过滤后的可调参数清单，格式与 describeParams 一致，直接进提示词。 */
export function describeTweakMenu(catalog, options = {}) {
    return describeParams(tweakParamCatalog(catalog, options));
}
