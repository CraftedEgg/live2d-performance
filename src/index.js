// live2d-performance — LLM 驱动的 Live2D 表演层。
//
// 纯逻辑（无 DOM、无框架依赖）：形状语法、校验、限速、缓存、时间线混合、
// 句末微拍、表演编排、导演提示词工具，以及一个框架无关的舞台适配器。
//
// 两个入口：
//   import { CompanionPerformance, PerformanceCache, ... } from 'live2d-performance';
//   import { PerformanceStage, createCubismSink } from 'live2d-performance/cubism-web';

export * from './grammar.js';
export * from './shape.js';
export * from './cache.js';
export * from './mixer.js';
export * from './performance.js';
export * from './director.js';
export * from './stage.js';
