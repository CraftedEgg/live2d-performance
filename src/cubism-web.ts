// 给 Web / Pixi / Cubism 宿主的入口：舞台适配器 + 一个 Cubism sink 工厂。
export {
  PerformanceStage,
  createCubismSink,
  createCubismWebSink,
  sampleNative,
} from './stage.js';
export type {
  AliasEntry,
  AliasMap,
  CleanTracks,
  CubismModelLike,
  CubismWebIdLike,
  CubismWebModelLike,
  NativeKey,
  PerformanceStageOptions,
  StageBeatInput,
  StageMessageInput,
} from './stage.js';
