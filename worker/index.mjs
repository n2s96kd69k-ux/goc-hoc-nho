import {transactTask} from './tasks.mjs';
import {transactFocus} from './focus.mjs';
import {verifiedUid,firestore,readDocument} from './transport.mjs';
import {transactEconomy, OWNER_UID} from './economy.mjs';
import {handleVactAi} from './vact-ai.mjs';
import {handleResearch} from './research.mjs';
import {handleResearchBankAi} from './research-bank-ai.mjs';
import {handleValidation} from './validation.mjs';
import {handleTutor} from './tutor.mjs';
import {handleBankPractice} from './bank-practice.mjs';
import {handleBankSolver} from './bank-solver.mjs';
import {handleBankPurge} from './bank-purge.mjs';
import {handleScanJobs,scanJobEngineVersion} from './scan-jobs.mjs';
import {runScheduledScanJobs} from './scan-runner.mjs';
export default {async scheduled(_controller,env){
  await runScheduledScanJobs(env);
},async fetch(request,env){
  const origin=request.headers.get('Origin');
  const allowed=['https://gochocnho.id.vn','https://www.gochocnho.id.vn'];
  const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'};
  if(allowed.includes(origin))Object.assign(headers,{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Allow-Methods':'GET, POST, OPTIONS'});
  const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers});
  if(origin&&!allowed.includes(origin))return reply({error:'origin-denied'},403);
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  const path=new URL(request.url).pathname;
  if(path==='/health'&&request.method==='GET')return reply({ok:true,service:'goc-hoc-nho-api',configured:!!(env.FIREBASE_PROJECT_ID&&env.FIREBASE_SERVICE_ACCOUNT&&env.FIREBASE_WEB_API_KEY),walletMigrationEnabled:false});
  if(path==='/api/vact/ai-settings'||path==='/api/vact/team-check'||path==='/api/vact/research-check'||path==='/api/vact/recognize')return handleVactAi(request,env,path,reply);
  if(path==='/api/research/validation')return handleValidation(request,env,reply);
  if(path==='/api/vact/tutor')return handleTutor(request,env,reply);
  if(path==='/api/research/bank-ai'||path.startsWith('/api/research/bank-ai/'))return handleResearchBankAi(request,env,path,reply);
  if(path==='/api/research/solve')return handleBankSolver(request,env,reply);
  if(path==='/api/research/scan-jobs'){
    Object.assign(headers,{'X-Research-Scan-Version':String(scanJobEngineVersion),'Access-Control-Expose-Headers':'X-Research-Scan-Version'});
    return handleScanJobs(request,env,reply);
  }
  if(path==='/api/research/trash/purge')return handleBankPurge(request,env,reply);
  if(path==='/api/research/practice')return handleBankPractice(request,env,reply);
  if(path.startsWith('/api/research/'))return handleResearch(request,env,path,reply);
  const diagnostic=path==='/api/status'&&request.method==='GET';
  if(!diagnostic&&(path!=='/api/economy'||request.method!=='POST'))return reply({error:'not-found'},404);
  try{
    const uid=await verifiedUid(request,env);
    if(diagnostic){
      const account=await readDocument(env,`users/${uid}`);
      if(!account || account.status==='banned')throw Error('access-denied');
      if(uid!==OWNER_UID && account.role!=='admin')throw Error('admin-required');
      const wallet=await readDocument(env,`users/${uid}/economy/wallet`);
      return reply({ok:true,authenticated:true,firestoreConnected:true,canonicalWalletExists:wallet!==null,walletMigrationEnabled:false});
    }
    const text=await request.text();if(text.length>8192)return reply({error:'request-too-large'},413);
    const command=JSON.parse(text);
    const result=typeof command?.type==='string'&&command.type.startsWith('focus-')
      ? await transactFocus(firestore(env),uid,command)
      : typeof command?.type==='string'&&command.type.startsWith('task-')
        ? await transactTask(firestore(env),uid,command)
        : await transactEconomy(firestore(env),uid,command,()=>new Date());return reply({ok:true,result});
  }catch(error){
    const message=error.message;
    const status=message==='unauthenticated'?401:['access-denied','admin-required','target-unavailable'].includes(message)?403:['configuration-error','service-auth-failed','database-error'].includes(message)?503:400;
    const known=['invalid-version','invalid-task-fields','task-id-in-use','task-not-found','subject-not-found','too-many-tasks','invalid-task','task-version-conflict','undo-insufficient-funds','invalid-duration','invalid-subject','session-exists','active-session-exists','session-not-found','session-not-active','session-closed','session-expired','focus-too-early','focus-version-conflict','invalid-transition','invalid-study-day','unauthenticated','access-denied','admin-required','target-unavailable','migration-required','operation-conflict','insufficient-funds','quantity-limit','balance-limit','earned-limit','item-unavailable','invalid-wallet','invalid-catalog','configuration-error','service-auth-failed','database-error','invalid-type','invalid-operation','invalid-target','invalid-item','invalid-amount','invalid-reason'];
    return reply({ok:false,error:known.includes(message)?message:'invalid-request'},status);
  }
}};
