import test from 'node:test';
import assert from 'node:assert/strict';
import {createPackage,verifyReport,envelope,unwrap,PACKAGE,REPORT} from '../js/research/phase3/protocol.mjs';

import {settings,reportFor} from './research-phase3-fixture.mjs';
test('versioned report validates identity and deliberately remains unverified',async()=>{
  const file=await createPackage('test-run',{id:'test-method',version:2},settings);
  const payload=await unwrap(file,PACKAGE);
  const job={...payload,id:payload.experimentId,packageChecksum:file.sha256,randomSeed:12,...settings.acceptanceCriteria,
    variables:settings.variables,sampleCount:settings.sampleCount,testStrategies:settings.testStrategies};
  const report=reportFor(job);
  const envelopeOK=await envelope(REPORT,report);
  assert.equal((await verifyReport(envelopeOK,job)).assurance,'UNVERIFIED');
  const analysis={integers:{matches:6,mismatches:0},fractions:{matches:4,mismatches:0},undefined:0};
  const analyzed=await verifyReport(await envelope(REPORT,{...report,analysis}),job);
  assert.deepEqual(analyzed.analysis,analysis);
  await assert.rejects(verifyReport(await envelope(REPORT,{...report,analysis:{...analysis,undefined:1}}),job),
    /Phân tích mẫu/);
  await assert.rejects(verifyReport({...envelopeOK,payload:envelopeOK.payload+' '},job),/checksum/);
  await assert.rejects(verifyReport(await envelope(REPORT,{...report,methodVersion:3}),job),/phiên bản/);
  await assert.rejects(verifyReport(await envelope(REPORT,{...report,assurance:'VERIFIED'}),job),/Nguồn/);
  await assert.rejects(verifyReport(await envelope(REPORT,{...report,counts:{...report.counts,matches:11}}),job),/Số liệu/);
  await assert.rejects(verifyReport(await envelope(REPORT,{...report,coverage:{random:10}}),job),/tiêu chí/);
});
