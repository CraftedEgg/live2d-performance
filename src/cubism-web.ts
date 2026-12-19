// 给 Web / Pixi / Cubism 宿主的入口：舞台适配器 + Cubism sink 工厂
// （动作层和状态层各一套）。
export {
  PerformanceStage,
  createCubismSink,
  createCubismStanceSink,
  createCubismWebSink,
  createCubismWebStanceSink,
  sampleNative,
} from './stage.js';
export {
  StanceStage,
  composeStance,
  describeCatalog,
  describeParams,
  expressionCatalog,
  expressionToStance,
  mirrorId,
  paramCatalog,
  parseStance,
} from './stance.js';
export type {
  AliasEntry,
  AliasMap,
  CleanTracks,
  CubismModelFullLike,
  CubismModelLike,
  CubismWebIdLike,
  CubismWebModelFullLike,
  CubismWebModelLike,
  NativeKey,
  PerformanceStageOptions,
  StageBeatInput,
  StageMessageInput,
} from './stage.js';
export type {
  CatalogInput,
  ComposeContext,
  ComposeInput,
  ComposeResult,
  ExpressionEntry,
  ExpressionParam,
  ParamCatalog,
  ParameterGroupInfo,
  ParameterInfo,
  Stance,
  StanceBlend,
  StanceInit,
  StanceParamValue,
  StanceSink,
  StanceStageOptions,
} from './stance.js';
