# live2d-performance

**让大模型给 Live2D 角色「写动作」，而不是从写死的表情表里挑。**

模型在回复里写一个很小的标记（例如 `[表演:reluctant_glance]`，和现有的 `[emotion]` 标记同一个思路）。本地把键变成几秒钟的**加性关键帧轨道**，叠在 Cubism 4 的标准参数上（头/身体角度、眉、眼皮、嘴型），并与宿主已有的表情、口型、眨眼、呼吸、物理混合。每条轨道首尾都归零，所以打断或新节拍重叠时不会跳。

TypeScript 源码，零运行时依赖，编译产物是纯 ESM（`dist/`），浏览器、Node、WebView、Electron 都能跑。

[English](README.md)

## 它解决什么

| 问题 | 这一层的做法 |
|---|---|
| 模型写的动作会抽风 | 闭式解的超速上限（每秒最多变多少原生单位），不合法就自动拉长/压幅到合法。 |
| 每次都问模型太贵 | 三层缓存：同名回放（0 token）、近义回放（0 token）、近似改写（~80 token），只有真 miss 才从零写（~300 token）。 |
| 总做同一个动作 | 变体池 + 疲劳 + 可配重复策略（off / limited / eager）。 |
| 动作和台词对不上 | 可把表演摊到已说出口的台词时长上（上限 1.8 倍），句末补极小的一拍。 |
| 坏 JSON 把参数写成 NaN | 硬校验逐条丢弃坏轨道（首尾归零、值域、时长、标准参数名）。 |
| 为什么她没动查不出来 | 每次表演留一条追踪：回放 / 改写 / 生成 / 跳过 + 原因。 |
| 表情只能从一张手写的固定表里选 | `expressionCatalog()` 读模型自己的 `exp3.json` / `cdi3.json`：表情会保持、会交叉淡化，可以组合和调强度，不用再维护 emotionMap |

## 安装

还没有发布到 npm。直接从 GitHub 装，或把 `dist/`（编译好的 ESM + `.d.ts`）拷进项目：

```bash
npm install github:CraftedEgg/live2d-performance
```

从源码构建需要 TypeScript 5：

```bash
npm run build          # tsc -p .
```

## 最小用法（Cubism Web SDK 宿主）

```js
import {
  CompanionPerformance,
  PerformanceCache,
  PerformanceStage,
  createCubismWebSink,
  createDirector,
} from 'live2d-performance';

// 1. 舞台：在宿主重算 drawable 之前把偏移加到模型上。
//    core 是 Cubism Web SDK 的 CubismModel（官方 web 示例 / Open-LLM-VTuber 里是 LAppModel.getModel()）。
const stage = new PerformanceStage({
  apply: createCubismWebSink(core),      // 内部按标准参数名解析成 CubismId 句柄
});

const origUpdate = core.update.bind(core);
core.update = function () {
  stage.update(performance.now());       // 先加偏移……
  return origUpdate();                   // ……再让 Cubism 重算并绘制
};

// 2. 缓存 + 导演 + 编排。
const cache = new PerformanceCache();

const director = createDirector({
  direction: directionPrompt,            // assets/direction.md 的全文
  complete: async ({ system, user }) => {
    // 宿主自己的 LLM 调用，返回模型文本
    return await yourModel({ system, user, maxTokens: 700 });
  },
});

const perf = new CompanionPerformance({
  cache,
  send: (message) => stage.play(message), // message = {type:'performance', id, beats}
  director,
});

// 冷启动灌种子（assets/seeds.json 里 12 条）
perf.loadSeeds(seedsJson);
```

> **Cubism Web SDK 的坑。** `CubismModel.addParameterValueById` 只认 `CubismId` 句柄
> （`getParameterId(i)` 的返回值），传字符串不报错，而是被静默塞进「不存在的参数」桶里。
> 所以要像上面那样用 `createCubismWebSink(core)`（挂载时按 `getParameterId(i).isEqual(name)`
> 解析一次句柄），不要直接 `createCubismSink(core)` 传字符串。`createCubismSink` 仍然
> 保留给参数 id 直接接受字符串的宿主。

### 回复里的标记

模型在回复里写 `[表演:reluctant_glance*0.7]`，宿主解析出来后：

```js
// 新一轮回复开始：重置每轮导演配额
perf.beginTurn();

// 每个标记（intensity 默认 1.0；line 是这句台词，用来按台词长度摊开时间）
await perf.perform('reluctant_glance', { intensity: 0.7, line: '我……其实有一点点在意。' });

// 可选：她还在说、一句台词说完时，补一个跟着节奏的小拍
perf.microBeat();
```

`perform()` 返回实际播出的 `PerfVariant`（没播则 `null`）。留着它可以稍后给反馈
（`perf.settle(variant, { positive: true, context: 'confession' })`）。

## 形状格式（模型输出）

```json
{"ms":1400,"tracks":{"ParamAngleX":[[0,0],[0.25,-0.32],[0.6,-0.3],[1,0]]}}
```

- `ms`：120–12000 毫秒
- `tracks`：标准参数名 → `[归一化时间 0–1, 归一化偏移 -1..1]`，2–12 个关键帧
- `amp`（可选）：参数名 → 原生满幅偏移，不写就用该参数自己的上限

**硬规则**（不满足则那条轨道被丢弃；一条都不剩整段不播）：

- 每条轨道首尾必须是 0（±0.02），时间首尾贴住 0/1（±0.05）
- 时间单调不减、值域 -1..1
- 参数名只能来自 18 个标准参数（`STANDARD_PARAM_NAMES`）：`ParamAngleX/Y/Z`、`ParamEyeLOpen/ROpen`、`ParamEyeBallX/Y`、`ParamBrowLY/RY`、`ParamBrowLAngle/RAngle`、`ParamMouthForm`、`ParamMouthOpenY`、`ParamEyeSmile`、`ParamCheek`、`ParamBodyAngleX/Y/Z`、`ParamBreath`

**软规则**（只诊断、写进追踪，不拒绝）：

- 同一刻明显在动的参数 ≤ 3（峰值 ≥ 该参数上限的 35%）
- 收势比起手慢（收势/起势 ≥ 1.2；提示词建议 1.45–2）
- 少于 3 个关键帧是「直上直下」的机械动作

**参数方向**（加性偏移，叠在基础值上）：

- `ParamAngleY` 负值低头、正值抬头
- `ParamEyeLOpen` / `ParamEyeROpen` 负值闭眼；正值常被上限吃掉
- `ParamBrowLY` / `ParamBrowRY` 正值抬眉
- `ParamMouthOpenY` 正值张嘴；`ParamMouthForm` 正值嘴角上扬
- `ParamBodyAngleX/Y/Z` 上限 ±10

## 表情状态（stance 层）

上面讲的都是**临时动作**：每条轨道首尾归零，说完就散了。表情正好相反——它要一直保持，
直到被下一个表情替换。这一层单独处理这件事，而且除了模型自己的文件什么都不需要：

```js
import {
  StanceStage,
  createCubismWebStanceSink,
  expressionCatalog,
  expressionToStance,
} from 'live2d-performance/cubism-web';

const stance = new StanceStage({ apply: createCubismWebStanceSink(core) });

stance.set(expressionToStance(catalog.find((e) => e.id === 'face_ink'), 0.8)); // 淡入并保持
stance.clear();                                                              // 淡出
// 每帧：基础参数之后、渲染之前
stance.update(performance.now());
```

`expressionCatalog()` 读模型自带的文件，所以不用再维护一份手写 emotionMap：

```js
const catalog = expressionCatalog({
  model3,        // model3.json
  cdi3,          // cdi3.json —— 参数的人话名
  files: { 'expressions/face_ink.exp3.json': faceInkJson, 'expressions/blush.exp3.json': blushJson },
});
describeCatalog(catalog);
// face_ink: PARAM_EXP3 (switch 3) add 1
// blush: ParamCheek (Blush) add 1, ParamEyeLSmile (…) add 0.6
```

**这不是「让 LLM 画一张新脸」。** `exp3.json` 本身就是一张参数表——一个表情文件可以就是
`PARAM_EXP3 = 1.0, Blend: Add`。所以模型能组合和调制**模型里已有**的部件
（脸黑 + 脸红，强度 60%），造不出模型里没有的图形。

三种混合，对应 Cubism 的三个写参数接口：

| 混合 | 写参数 | 含义 |
|---|---|---|
| `add` | `addParameterValueById(id, v × env)` | 偏移，大多数表情文件用的是这个 |
| `multiply` | `multiplyParameterValueById(id, v, env)` | 倍率，颜色、明暗 |
| `overwrite` | `setParameterValueById(id, v, env)` | 绝对值，SDK 按 `env` 做 lerp |

`env` 是包络：淡入、保持为 1、淡出。`intensity` 缩放 `add` 的偏移和 `multiply` 的倍率；
对 `overwrite` 它变成写入权重，目标值保持绝对值，只缩混合比例。替换表情时只用一个进度
（新状态的 `in`）交叉淡化：两边都设置的参数先插值、只写一次，所以共享值不会脉冲、overwrite
也不会漏出底色；两边混合方式不同时才退回两段带权重的写入。

两个要知道的坑：

- **开关参数只有 0/1。** `PARAM_EXP3`、`ParamFaceInkOn` 这类控制部件显隐，半开状态看着像
  渲染 bug。开关不参与强度缩放：强度大于 0 时保持 0/1，强度为 0 时整个效果不生效。
  混合方式照抄原文件的 `Blend`。
- **表情和动作会抢同一个参数。** 表情动了眉毛、动作又去动眉毛，会叠加过头。要么表情占住
  该参数、让动作让路，要么在保持表情时把动作强度压下来。

stance 层是可选的：只有动作层也能用；`StanceStage` 接受任何有 `add` 的 sink（缺
`multiply` / `set` 时会回报降级，而不是自己猜）。

在真实模型上验证过：两个模型分别有 15 个和 7 个可用表情（其中一个表情是编辑器填充——所有
参数都是 `add 0`——会被自动丢掉）。在运行中的页面上打开脸黑开关，`PARAM_EXP3` 从 0 变成 1，
脸确实变暗；再切到另一个表情，前一个淡出、后一个淡入。

### 设计一个模型里没有的表情

模型自带的几个表情只是它参数空间里的几个点。想让模型设计新表情，稳的形态是
**基座 + 调制**，不是「从零写二十个参数然后祈祷」：挑一个已经最接近的表情，再调两三个
参数。

```js
const params = paramCatalog(cdi3);   // 全部参数，按组、带人话名
describeParams(params, { groups: ['Face', 'Eyes', 'Eyebrows', 'Mouth'] });
// Face: ParamAngleX (Angle_X), ParamCheek (Blush), ParamFaceInkOn (Face Ink_Display)
// Eyes: ParamEyeLOpen (Eye L_Open), ParamEyeLSmile (Eye L_Smile), ParamEyeROpen (Eye R_Open), …
// Eyebrows: ParamBrowLY (Eyebrow L_Y), ParamBrowLAngle (Eyebrow L_Angle), …

const { stance, notes } = composeStance(
  { base: '04 脸红', tweak: { ParamEyeLSmile: 0.6, ParamBrowLY: -0.3 } },
  { expressions: catalog, params },
);
// stance: 脸红 + 眯眼 + 压眉
// notes:  ['ParamEyeLSmile mirrored to ParamEyeRSmile', 'ParamBrowLY mirrored to ParamBrowRY']
```

`composeStance` 会强制下面几条（每一条都是实测里真的出过问题的）：

- 基座必须存在；不存在的基座会记进 `notes`，而调制部分照常生效
- 调制同一个参数是**替换**，不是叠加
- 未知参数丢掉并记进 `notes`
- 开关参数（`…On`、`…Display`、`…Effect`）取整到 0/1——半开状态看着像渲染 bug
- 左右对称参数的另一侧自动补齐，除非你自己也写了

它做不到的是**加图形**：脸颊上多一条泪痕、换一双眼睛、一道疤，那是美术，不是参数。
颜色和明暗是例外：模型如果有颜色参数（`Blush`、`ParamAllColor*`、`Paramcol_*`），照样能驱动。

### 给 LLM 的表情规格与提示词菜单

`resolveFaceSpec(input, context)` 是 `composeStance` 之上的高层入口，接受情绪词、表情 id
或 `FaceSpec` 对象：

```js
import {
  resolveFaceSpec, applyFaceSpec, describeExpressionMenu, describeTweakMenu, tweakParamCatalog,
  paramCatalog,
} from 'live2d-performance';

const context = {
  expressions: catalog,
  params: paramCatalog(cdi3),
  book: {
    happy: { base: 'blush', tweak: { ParamEyeLSmile: 0.6 }, transition: 160 },
    shy: 'blush',
    angry: null, // 回到中性
  },
};

resolveFaceSpec('happy', context);
resolveFaceSpec({ base: 'blush', tweak: { ParamBrowLY: -0.3 }, intensity: 0.8 }, context);
// -> { ok: true, neutral: false, stance, notes }
```

- 字符串先查 `context.book`（忽略大小写），再当模型表情 id；`'neutral'` 永远表示回中性。
- 没有 `base` / `tweak`（或 `base: null` / `'neutral'`）的规格是从中性开始的绝对快照，
  不在当前表情上做相对补丁；组合方式只有 `base` + `tweak`。
- `applyFaceSpec(stage, input, context)` 负责落地：有 stance 就 `set`，明确回中性就 `clear`，
  无效输入什么都不做。
- `transition` 覆盖 A → B 的交叉淡化时长；`in` / `out` 仍分别控制进入和离开。
- `faceMoods` 导出固定的 11 个情绪词；表情册的键由宿主自定义。

提示词用两个精简助手就够：

```js
describeExpressionMenu(catalog, { tags: { blush: ['shy', 'happy'] } });
// blush [shy, happy] —— 只给 id 和标签；要看完整参数再用 describeCatalog

describeTweakMenu(paramCatalog(cdi3));
// Face: ParamCheek (Blush), ParamFaceInkOn (Face Ink_Display)
// 只留 Face / Eyes / Brows / Mouth，排除 ParamAngle* / BodyAngle* / Breath / EyeBall* /
// EyeOpen / MouthOpenY / Neck / Head / Torso
```

`tweakParamCatalog(catalog, { groups, exclude })` 返回过滤后的参数目录；`groups: null` 在通道
排除之前保留所有组，`exclude` 用来按模型追加要排除的参数 id。默认模式忽略组名大小写，
并且只要组里包含核心五官参数就会识别，所以本地化的组名（例如「五官组」）也能出菜单。

## 缓存

```js
const json = cache.toJson();                       // 持久化
const restored = PerformanceCache.fromJson(json);
```

| 情况 | 动作 | token |
|---|---|---|
| 同名语义键 | 回放 | 0 |
| 词集合 Jaccard ≥ 0.6 | 回放 | 0 |
| ≥ 0.3 | 把旧曲线交给模型改写 | ~80 |
| 都没有 | 从零生成 | ~300 |

- 每个语义键最多 6 个变体，按「质量 × 疲劳 × 权重」挑
- 疲劳：刚用过降到 0.15，24 小时线性恢复
- 试用期：用够 3 次、负反馈 > 30% 淘汰；转正后：用够 10 次、负反馈 > 35% 淘汰
- 宏挖掘：`recordSequence(first, second)` + `mineMacros()`，`P(B|A) ≥ 0.45` 且样本 ≥ 12

## 重复抑制（可配）

```js
const perf = new CompanionPerformance({
  cache, send, director,
  repeatPolicy: 'limited',   // 'off' | 'limited' | 'eager'
});
```

- `off`：重复也照常回放
- `limited`（默认）：20 秒内重复时重写一条，每分钟最多 2 次
- `eager`：20 秒窗口内重复就重写

`perf.repeatPolicy` 随时可改。`beginTurn()` 重置每轮配额：一轮最多 1 次导演调用
（`CompanionPerformance.maxDirectorCallsPerTurn`），多的记 `skipped (turn cap)`。

## 追踪

```js
perf.trace   // 最近 32 条 PerformanceTraceEntry
// [perf] replay  key=reluctant_glance amp=0.60 ms=1400 tracks=3
// [perf] miss    key=glance_away amp=1.00 ms=2000 tracks=2 (speech 2000ms -> 2000ms)
// [perf] skipped key=xxx amp=1.00 (no director)
```

构造时传 `logger: (line) => console.log(line)` 可以把每条打出来。

## 接入宿主

### Open-LLM-VTuber（Cubism Web SDK）

- **挂点**：`LAppModel.update()`（`Open-LLM-VTuber-Web` 的 `src/renderer/WebSDK/src/lappmodel.ts`）
  最后是 `this._model.update()`。加性偏移必须在基础参数写完、这次调用之前加上——包住
  CubismModel 的 `update` 即可（在当前 Web 构建上验证，约 50fps）。
- **宿主每帧已经写好的基础参数**：动作、眨眼、表情、拖拽、呼吸、物理、口型。本层只做加法，
  不设绝对值。
- **sink**：用 `createCubismWebSink(coreModel)`，见上面的坑。
- **典型挂法**：

```js
const lm = window.getLive2DManager().getModel(0);   // LAppModel
const core = lm.getModel();                         // CubismModel
const sink = createCubismWebSink(core);
/* 挂一个会调 sink 的 PerformanceStage，并让它跑在 core.update() 之前 */
```

### 其他宿主（WebView、Electron、测试）

舞台层不假设页面长什么样。任何持有 Cubism Web 模型的前端都可以把 `PerformanceStage`
挂到自己的更新循环里，喂 `stage.play(beats)`。缓存和导演都是纯数据，所以逻辑不在页面里
的宿主（手机 WebView 桥、Electron 主进程、无头测试）可以保留自己的编排，只借这个包做
校验、混合和加性舞台。

## 仓库里有什么

| 文件 | 内容 |
|---|---|
| `src/grammar.ts` | 标准参数、幅度/速度上限、时长边界、台词估时、重复策略常量、工具函数 |
| `src/shape.ts` | 形状解析与校验、按强度展开、限速修正、摊开、句末微拍素材、软规则诊断 |
| `src/cache.ts` | 三层检索、变体池、试用期、疲劳、宏挖掘、JSON 持久化 |
| `src/mixer.ts` | 时间线编译、重叠混合、采样验证、强度压制 |
| `src/performance.ts` | 编排：缓存 → 导演 → 修正 → 发送；追踪；重复抑制；每轮配额 |
| `src/director.ts` | 提示词输入构造、JSON 抽取、回复解析、`createDirector` |
| `src/stage.ts` | 逐帧加性舞台；`createCubismSink`、`createCubismWebSink`、`createCubismStanceSink`、`createCubismWebStanceSink` |
| `src/stance.ts` | 表情状态：解析校验、交叉淡化舞台、从 `exp3.json` + `cdi3.json` 生成表情表 |
| `src/face.ts` | `FaceSpec` / `resolveFaceSpec` / `applyFaceSpec`、情绪册、精简表情与可调参数菜单 |
| `src/cubism-web.ts` | `live2d-performance/cubism-web` 入口 |
| `dist/` | tsc 编译产物（ESM JS + `.d.ts`），运行时入口 |
| `assets/direction.md` | 给导演模型的系统提示词（形状语法、正负方向、规则） |
| `assets/seeds.json` | 12 条手写种子表演 |

## 测试

```bash
node --test
```

132 个用例，覆盖形状校验、限速、缓存、混合、编排、导演解析、舞台、两种 Cubism sink，
stance 层（包络、交叉淡化、三种混合、强度、表情表生成），以及 FaceSpec / 菜单 / 情绪册层。

## 边界 / 说明

- 只负责表演层：不含 LLM HTTP 客户端、不含 UI、不含存储。
- 不绑定任何角色或模型。模型缺的参数会被跳过；可用 `alias` 映射到自定义参数 id。
- 标准参数名和 Cubism 4 的 `ParamAngleX`、`ParamEyeLOpen` 等一致。
- 本包不含任何 Live2D 模型素材。

## 许可

MIT，见 [LICENSE](LICENSE)。
