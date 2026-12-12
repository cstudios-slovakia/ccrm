/*
  Proposal 6: the client folder checklist lives in chain.ts next to the deal
  stages it shares; this module is the documented entry point of the plan.
*/
export { folderChecklist, DEAL_STAGES, stageLabel, stageOfKind } from "./chain.ts";
export type { DealStage, FolderChecklistItem } from "./chain.ts";
