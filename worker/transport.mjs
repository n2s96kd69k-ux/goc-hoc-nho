const scanWorkerMeter = Symbol('scanWorkerMeter');

export function scanWorkerEnvironment(env,meter) {
  return Object.defineProperty(Object.create(env),scanWorkerMeter,{value:meter});
}

export function scanWorkerFetch(env,url,options={},database=false) {
  const meter = env[scanWorkerMeter];
  if (!meter) return fetch(url,options);
  if (meter.requests>=meter.limit-(meter.settling ? 0 : 8)) throw Error('scan-job-runtime-budget');
  meter.requests++;
  const signals = [options.signal];
  if (!meter.settling) signals.push(meter.signal);
  if (database) signals.push(AbortSignal.timeout(meter.settling ? 6000 : 20000));
  return fetch(url,{...options,redirect:'manual',signal:AbortSignal.any(signals.filter(Boolean))});
}

const enc = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const json64 = v => b64(enc.encode(JSON.stringify(v)));
let cachedToken;
async function credentials(env) {
  const account = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT || '{}');
  if(account.project_id !== env.FIREBASE_PROJECT_ID || !account.private_key || !account.client_email) throw Error('configuration-error');
  return account;
}
export async function accessToken(env) {
  const account=await credentials(env), now=Math.floor(Date.now()/1000);
  if(cachedToken?.email===account.client_email && cachedToken.exp>now+60)return cachedToken.token;
  const unsigned=json64({alg:'RS256',typ:'JWT'})+'.'+json64({iss:account.client_email,scope:'https://www.googleapis.com/auth/datastore',aud:'https://oauth2.googleapis.com/token',iat:now,exp:now+3600});
  const pem=account.private_key.replace(/-----[^-]+-----/g,'').replace(/\s/g,'');
  const key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(pem),c=>c.charCodeAt(0)),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,enc.encode(unsigned));
  const response=await scanWorkerFetch(env,'https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:unsigned+'.'+b64(new Uint8Array(signature))})},true);
  const result=await response.json();if(!response.ok || !result.access_token)throw Error('service-auth-failed');
  cachedToken={email:account.client_email,exp:now+result.expires_in,token:result.access_token};return result.access_token;
}
export async function verifiedUid(request,env) {
  const match=/^Bearer ([^\s]+)$/.exec(request.headers.get('Authorization')||'');
  if(!match || match[1].length>16000)throw Error('unauthenticated');
  if(!env.FIREBASE_WEB_API_KEY)throw Error('configuration-error');
  const response=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+encodeURIComponent(env.FIREBASE_WEB_API_KEY),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:match[1]})});
  const data=await response.json();
  if(!response.ok || !data.users?.[0]?.localId || data.users[0].disabled)throw Error('unauthenticated');
  return data.users[0].localId;
}
export function encode(value) {
  if(value===null)return {nullValue:null};
  if(value instanceof Date)return {timestampValue:value.toISOString()};
  if(typeof value==='string')return {stringValue:value};
  if(typeof value==='boolean')return {booleanValue:value};
  if(typeof value==='number'&&Number.isFinite(value))return Number.isSafeInteger(value)?{integerValue:String(value)}:{doubleValue:value};
  if(Array.isArray(value))return {arrayValue:{values:value.map(encode)}};
  if(value && typeof value==='object')return {mapValue:{fields:Object.fromEntries(Object.entries(value).map(([k,v])=>[k,encode(v)]))}};
  throw Error('invalid-value');
}
export function decode(value) {
  if('nullValue'in value)return null;
  for(const key of ['stringValue','booleanValue','timestampValue'])if(key in value)return value[key];
  if('integerValue'in value)return Number(value.integerValue);
  if('doubleValue'in value)return value.doubleValue;
  if('arrayValue'in value)return (value.arrayValue.values||[]).map(decode);
  return Object.fromEntries(Object.entries(value.mapValue?.fields||{}).map(([k,v])=>[k,decode(v)]));
}
export function firestore(env) {
  const base=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)`;
  const prefix=`projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/`;
  async function api(path,body) {
    const response=await scanWorkerFetch(env,base+path,{method:'POST',headers:{Authorization:'Bearer '+await accessToken(env),'Content-Type':'application/json'},body:JSON.stringify(body)},true);
    const data=await response.json();if(!response.ok){throw Object.assign(new Error('database-error'), {retry:data.error?.status==='ABORTED'});}return data;
  }
  return {doc:path=>prefix+path,async runTransaction(fn){
    for(let attempt=0;attempt<4;attempt++){
      let transaction;
      try {
        ({transaction} = await api('/documents:beginTransaction', {options:{readWrite:{}}}));
        const writes = [];
        const getAll = async (...names) => {
          const rows = await api('/documents:batchGet', {documents: names, transaction});
          const documents = new Map(rows.map(row => [row.found?.name || row.missing, row.found]));
          return names.map(name => {
            const document = documents.get(name);
            return {exists: !!document, data: () => document ? decode({mapValue: {fields: document.fields}}) : undefined};
          });
        };
        /**
         * @param {string} collection
         * @param {{field?: string, value?: unknown, operator?: string, limit?: number, after?: string, afterValue?: unknown, descending?: boolean, orderField?: string, namesOnly?: boolean}} [options]
         */
        const list = async (collection, {field, value, operator = 'EQUAL', limit = 100, after, afterValue, descending = false, orderField = '__name__', namesOnly = false} = {}) => {
          const segments = collection.slice(prefix.length).split('/');
          const collectionId = segments.pop();
          const parent = segments.map(encodeURIComponent).join('/');
          const direction = descending ? 'DESCENDING' : 'ASCENDING';
          const orderBy = [{field: {fieldPath: orderField}, direction}];
          if (afterValue !== undefined) orderBy.push({field: {fieldPath: '__name__'}, direction});
          const rows = await api('/documents/' + parent + ':runQuery', {
            transaction,
            structuredQuery: {
              from: [{collectionId}], limit, orderBy,
              ...(namesOnly ? {select:{fields:[{fieldPath:'__name__'}]}} : {}),
              ...(field ? {where: {fieldFilter: {field: {fieldPath: field}, op: operator, value: encode(value)}}} : {}),
              ...(after ? {startAt: {values: [...(afterValue === undefined ? [] : [encode(afterValue)]), {referenceValue: after}], before: false}} : {}),
            },
          });
          return rows.flatMap(({document}) => document ? [{
            name: document.name, data: decode({mapValue:{fields:document.fields}}),
          }] : []);
        };
        const result=await fn({
          get: async name => (await getAll(name))[0],
          getAll, list, find: (collection, field, value, limit) => list(collection, {field, value, limit}),
          set:(name,value)=>writes.push({update:{name,fields:encode(value).mapValue.fields}}),
          create:(name,value)=>writes.push({update:{name,fields:encode(value).mapValue.fields},currentDocument:{exists:false}}),
          delete:name=>writes.push({delete:name}),
          update:(name,value)=>writes.push({update:{name,fields:encode(value).mapValue.fields},updateMask:{fieldPaths:Object.keys(value)},currentDocument:{exists:true}}),
        });
        await api('/documents:commit',{transaction,writes});return result;
      } catch (error) {
        if (transaction) await api('/documents:rollback', {transaction}).catch(() => {});
        if (!error.retry || attempt === 3) throw error;
        // A delay with jitter avoids restarting two contending writers in lockstep.
        const backoff = 40 * 2 ** attempt;
        await new Promise(resolve => setTimeout(resolve, backoff + Math.random() * backoff));
      }
    }
  }};
}

export async function readDocument(env, path) {
  const url=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(env.FIREBASE_PROJECT_ID)}/databases/(default)/documents/${path.split('/').map(encodeURIComponent).join('/')}`;
  const response=await scanWorkerFetch(env,url,{headers:{Authorization:'Bearer '+await accessToken(env)}},true);
  if(response.status===404)return null;
  if(!response.ok)throw Error('database-error');
  const doc=await response.json();return decode({mapValue:{fields:doc.fields}});
}
