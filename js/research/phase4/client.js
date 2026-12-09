import {getCurrentUser} from '../../cloud.js';

export async function validationRequest(action,fields={}) {
  const user=getCurrentUser();
  if(!user)throw Error('Phiên đăng nhập đã hết hạn.');
  const token=await user.getIdToken();
  if(getCurrentUser()!==user)throw Error('Tài khoản đã thay đổi.');
  const response=await fetch('https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/validation',{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({action,...fields}),signal:AbortSignal.timeout(45000),cache:'no-store',
  });
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data?.ok)throw Object.assign(Error(data?.error&&data.error!=='not-found'?
    data.error:'Máy chủ kiểm định chưa khả dụng.'),{conflict:response.status===409});
  return data.result;
}
