export const settings={
  variables:['x'],variableDomains:{x:{min:'-10',max:'10',step:'1/2'}},candidateExpression:'x*x/x',
  referenceExpression:'x',referenceSolverId:'expression',applicabilityConditions:'',sampleCount:10,
  randomSeed:12,absoluteTolerance:0,relativeTolerance:0,testStrategies:['boundary','random'],
  resourceLimits:{wallSeconds:30,cpuSeconds:25,memoryMiB:512},acceptanceCriteria:{minEvaluated:10,minPassRate:1},
  regressionCases:[],holdoutCases:[],properties:[],
};
export function reportFor(job,overrides={}) {
  return {
    schemaVersion:1,experimentId:job.id,methodId:job.methodId,methodVersion:job.methodVersion,
    methodContentHash:job.methodContentHash,packageChecksum:job.packageChecksum,referenceSolverVersion:'1',
    randomSeed:12,engineVersion:'1.0.0',source:'LOCAL',assurance:'UNVERIFIED',status:'COMPLETED',outcome:'PASSED',
    counts:{generated:10,unique:10,valid:10,outside:0,invalid:0,evaluated:10,matches:10,mismatches:0,inconclusive:0,timeouts:0},
    coverage:{boundary:4,random:6},counterexamples:[],referenceErrors:{},passRate:1,benchmark:{},
    symbolic:{status:'UNKNOWN',method:'Committee test',assumptions:{x:'real'}},
    elapsedSeconds:0.5,limitations:['Finite experiment'],createdAt:new Date().toISOString(),...overrides,
  };
}
