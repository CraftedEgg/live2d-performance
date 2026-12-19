// 给 Web / Pixi / Cubism 宿主的入口：舞台适配器 + Cubism sink 工厂
// （动作层和状态层各一套）。
export { PerformanceStage, createCubismSink, createCubismStanceSink, createCubismWebSink, createCubismWebStanceSink, sampleNative, } from './stage.js';
export { StanceStage, composeStance, describeCatalog, describeParams, expressionCatalog, expressionToStance, mirrorId, paramCatalog, parseStance, } from './stance.js';
