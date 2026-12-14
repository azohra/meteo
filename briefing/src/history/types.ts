/** A republication, stated: the loader kept the run line with the latest `generatedAt` and these are the stamps it discarded (archive order). */
export interface HistoryRevision {
  referenceTime: string;
  keptGeneratedAt: string;
  supersededGeneratedAt: string[];
}
