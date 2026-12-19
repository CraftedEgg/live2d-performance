// live2d-performance — LLM 驱动的 Live2D 表演层。
//
// 纯逻辑（无 DOM、无框架依赖）：形状语法、校验、限速、缓存、时间线混合、
// 句末微拍、表演编排、导演提示词工具，以及一个框架无关的舞台适配器。
// 状态层（表情）另有一份：读模型自己的 exp3.json / cdi3.json，按
// add / multiply / overwrite 三种混合写参数。
//
// 两个入口：
//   import { CompanionPerformance, PerformanceCache, ... } from 'live2d-performance';
//   import { PerformanceStage, createCubismSink } from 'live2d-performance/cubism-web';

export * from './grammar.js';
export * from './shape.js';
export * from './stance.js';
export * from './face.js';
export * from './cache.js';
export * from './mixer.js';
export * from './performance.js';
export * from './director.js';
export * from './stage.js';
