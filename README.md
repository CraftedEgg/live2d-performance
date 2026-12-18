# live2d-performance

**让大模型给 Live2D 角色「写动作」，而不是从人写死的表情表里挑。**

模型输出一个带时间轴的 JSON（关键帧轨道），本地负责校验、限速、缓存、混合，最后逐帧把偏移加到 Cubism 参数上。它不是逐帧问模型，也不是让模型碰骨骼——模型只当「导演」，写它想让她怎么动。

TypeScript 源码，零依赖，编译产物是纯 ESM JavaScript（`dist/`），浏览器、Node、WebView、Electron 都能跑。

## 它解决什么

- **模型写的动作会抽风** → 本地有闭式解的超速上限（每秒最多变多少原生单位），任何输入落地都合法。
- **每次都问模型太贵** → 三层缓存：精确命中回放（0 token）、近义回放（0 token）、近似改写（~80 token）、没有才从零写（~300 token）。
- **总做同一个动作** → 变体池 + 疲劳项 + 可配的重复重写策略。
- **动作和台词对不上** → 按已说出口的时长摊开（上限 1.8 倍），句末补极小的一拍。
- **坏 JSON 把参数写成 NaN** → 硬校验整条轨道拒绝，只接受首尾归零、值域合法、时长合法、标准参数名的形状。
- **为什么她没动查不出来** → 每次表演留一条追踪（回放/改写/生成/跳过 + 原因）。

## 安装

```bash
npm install live2d-performance
```

或者直接把 `dist/`（编译好的 ESM JS + `.d.ts`）拷进项目。从源码构建：

```bash
npm run build          # tsc -p .
```

本机没有 npm，但机器上有现成的 TypeScript 编译器，可以这样跑：

```powershell
node "F:\blockbench-mcp\node_modules\typescript\lib\tsc.js" -p .
```

（或 `D:\mc-gui-crafter\node_modules\typescript\lib\tsc.js`，TypeScript 6.0.3）

## 最小用法

### 1. 宿主准备

```js
import {
  CompanionPerformance,
  PerformanceCache,
  PerformanceStage,
  createCubismSink,
  createDirector,
} from 'live2d-performance';
```

**舞台**（每帧调用 `update`）：

```js
const stage = new PerformanceStage({
  // model 是 Cubism Web 的 CubismModel（有 addParameterValueById）
  apply: createCubismSink(model),
});

// 每帧：在宿主写完基础表情/眨眼/口型之后、物理/渲染之前
stage.update(nowMs);
```

**缓存 + 导演 + 编排**：

```js
const cache = new PerformanceCache();

const director = createDirector({
  direction: directionPrompt,          // assets/direction.md 的全文
  complete: async ({ system, user }) => {
    // 宿主自己的 LLM 调用；返回模型文本
    return await yourModel({ system, user, maxTokens: 700 });
  },
});

const perf = new CompanionPerformance({
  cache,
  send: (message) => stage.play(message),   // message = {type:'performance', id, beats}
  director,
});

// 冷启动灌种子（assets/seeds.json 里 12 条）
perf.loadSeeds(seedsJson);
```

### 2. 回复里带标记

模型在回复里写 `[表演:reluctant_glance*0.7]`，宿主解析出来后：

```js
// 一轮新回复开始
perf.beginTurn();

// 每个标记
await perf.perform('reluctant_glance', { intensity: 0.7, line: '我……其实有一点点在意。' });

// 句子说完（可选，跟着台词节奏补一小拍）
perf.microBeat();
```

### 3. 反馈（可选）

```js
// 用户笑了 / 被打断，调用方才知道正负
perf.settle(variant, { positive: true, context: 'confession' });
```

`perform` 返回的就是 `PerfVariant`（没播则 `null`），把它留着交给 `settle`。

## 形状格式（模型输出）

```json
{"ms":1400,"tracks":{"ParamAngleX":[[0,0],[0.25,-0.32],[0.6,-0.3],[1,0]]}}
```

- `ms`：120–12000 毫秒
- `tracks`：标准参数名 → `[时间 0–1, 归一化偏移 -1..1]`，2–12 个关键帧
- `amp`（可选）：参数名 → 原生单位满幅，不写就是该参数上限

**硬规则**（不满足则那条轨道被丢弃；一条都不剩整段不播）：

- 每条轨道首尾必须是 0（±0.02），时间首尾贴住 0/1（±0.05）
- 时间单调不减、值域 -1..1
- 参数名只能来自 18 个标准参数（见 `standardParams`）

**软规则**（只诊断，不拒绝，写进追踪）：

- 同一刻明显在动的参数 ≤ 3（峰值位移 ≥ 参数上限 35% 才算「明显」）
- 收势比起手慢（收势/起势 ≥ 1.2；提示词建议 1.45–2）
- 少于 3 个关键帧是「直上直下」

**参数方向**（加性偏移，叠在基础值上）：

- `ParamAngleY` 负值低头、正值抬头
- `ParamEyeLOpen` / `ParamEyeROpen` 负值闭眼；正值常被上限吃掉
- `ParamBrowLY` / `ParamBrowRY` 正值抬眉
- `ParamMouthOpenY` 正值张嘴；`ParamMouthForm` 正值嘴角上扬
- `ParamBodyAngleX/Y/Z` 上限 ±10

## 接入宿主

### DSH Go（Flutter + WebView）

DSH Go 的舞台本来就是 WebView 里的 JS。把 `stage.js` 换成这里的 `PerformanceStage` 即可：

```js
// stage.js 里
const stage = new PerformanceStage({ apply: (param, offset) => m.add(param, offset) });
// 原来 `performance` 命令的处理换成 stage.play(payload)
// 每帧在 actions 之后、渲染之前调 stage.update(performance.now())
```

Dart 侧目前还有一份参考实现；要完全共用这个库，可以把 `companion_performance.dart` 的缓存/导演/编排搬到 WebView 里，Dart 只转发意图和收追踪。

### OLV / 任意 Web Live2D

```js
import { PerformanceStage, createCubismSink } from 'live2d-performance/cubism-web';

// 在 Pixi/Cubism 更新完基础参数之后调用
const stage = new PerformanceStage({ apply: createCubismSink(model) });

// 每帧 tick
stage.update(nowMs);

// 收到一次表演
stage.play({ beats: [{ at: 0, ms: 1400, tracks: { ParamAngleX: [[0,0],[0.3,-10],[1,0]] } }] });
```

`createCubismSink(model, { alias })` 支持把标准参数名映射到模型自己的参数 id（`alias` 形如 `{ ParamAngleX: { ids: ['ParamAngleX'], scale: 1 } }`）。模型没有的参数会被 `addParameterValueById` 忽略。

**注意**：`apply` 只加偏移，不设绝对值。最终值 = 基础值 + 偏移，所以必须在宿主写完基础参数（表情、眨眼、口型、待机动作）之后调用，并且演出结束后偏移自动归零（每条轨道首尾归零）。

## 缓存

```js
// 持久化
const json = cache.toJson();
const restored = PerformanceCache.fromJson(json);
```

三层检索：

| 情况 | 动作 | token |
|---|---|---|
| 同名语义 | 回放 | 0 |
| 词集合 Jaccard ≥ 0.6 | 回放 | 0 |
| ≥ 0.3 | 把旧曲线交给模型改写 | ~80 |
| 都没有 | 从零生成 | ~300 |

- 每个语义默认最多 6 个变体，按「质量 × 疲劳 × 权重」挑
- 疲劳：刚用过降到 0.15，24 小时线性恢复
- 试用期用够 3 次、负反馈 > 30% 淘汰；转正后用够 10 次、负反馈 > 35% 淘汰
- 宏挖掘：`recordSequence(first, second)` + `mineMacros()`，`P(B|A) ≥ 0.45` 且样本 ≥ 12

## 重复抑制（可配）

```js
const perf = new CompanionPerformance({
  cache, send, director,
  repeatPolicy: 'limited',   // 'off' | 'limited' | 'eager'
});
```

- `off`：重复也回放
- `limited`（默认）：20 秒内重复时重写一条，每分钟最多 2 次
- `eager`：重复就重写（仍在 20 秒窗口内）

`perf.repeatPolicy` 可以随时改。

## 每轮配额

`beginTurn()` 重置配额；一轮最多 1 次模型调用（`CompanionPerformance.maxDirectorCallsPerTurn`），多的记 `skipped (turn cap)`。

## 追踪

```js
perf.trace   // 最近 32 条 PerformanceTraceEntry
// [perf] replay  key=reluctant_glance amp=0.60 ms=1400 tracks=3
// [perf] miss    key=glance_away amp=1.00 ms=2000 tracks=2 (speech 2000ms -> 2000ms)
// [perf] skipped key=xxx amp=1.00 (no director)
```

构造时传 `logger: (line) => console.log(line)` 可以把每一条打出来。

## 文件

| 文件 | 内容 |
|---|---|
| `src/grammar.ts` | 标准参数、幅度上限、速度上限、时长边界、台词估时、重复策略常量、工具函数 |
| `src/shape.ts` | 形状解析与校验、按强度展开、限速修正、摊开、句末微拍素材、软规则诊断 |
| `src/cache.ts` | 三层检索、变体池、试用期、疲劳、宏挖掘、JSON 持久化 |
| `src/mixer.ts` | 时间线编译、重叠混合、采样验证、强度压制 |
| `src/performance.ts` | 编排：缓存 → 导演 → 修正 → 发送；追踪；重复抑制；每轮配额 |
| `src/director.ts` | 输入构造、JSON 抽取、回复解析、`createDirector` |
| `src/stage.ts` | 舞台：逐帧播放加性轨道；`createCubismSink` |
| `src/cubism-web.ts` | `live2d-performance/cubism-web` 入口 |
| `dist/` | tsc 编译产物（ESM JS + `.d.ts`），运行时入口 |
| `assets/direction.md` | 给模型的编排提示词 |
| `assets/seeds.json` | 12 条手写种子动作 |

## 测试

```bash
node --test "test/*.test.js"
```

73 个用例（`node --test`，测试跑的是 `dist/`），覆盖形状校验、限速、缓存、混合、编排、导演解析、舞台与 Cubism sink。

## 许可

MIT。见 `LICENSE`。

## 说明

- 标准参数名和 Cubism 4 的 `ParamAngleX` 等一致；不同模型缺的参数会被跳过，可以用 `alias` 映射。
- 这个库只负责「表演」：不包含 LLM HTTP 客户端、不包含 UI、不包含存储。
- 它不绑定任何具体角色或模型。
