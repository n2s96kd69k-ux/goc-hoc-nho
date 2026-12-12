import {getAccountAccess,getCurrentUser} from '../../cloud.js';
import {escapeHtml as esc} from '../../utils.js';
import {block,button,dialog,download,field,renderMath,saveButton,saveJson,status,submit} from '../ui.js';
import {phase2Store} from './store.js?v=research-routes';
import {researchStore} from '../store.js';
import {showAssets} from '../editors.js';
import {formatNumber,researchIcon,researchMetrics,researchRoles} from '../layouts.js?v=runtime';
import {states,roles,pendingResearchRoles,knowledgeFields,methodFields,experimentFields,promptFor,estimate,eligible,maxResultBytes,splitBatches} from './model.mjs?v=research-pdf-engine';

const labels={groups:'Phân loại kiến thức',knowledge:'Kho kiến thức nền tảng',methods:'Kho phương pháp giải',
  experiments:'Hàng đợi thực nghiệm',logs:'Lịch sử nghiên cứu',tasks:'Nhiệm vụ nghiên cứu',
  review:'Phản biện nghiên cứu'};
const menu=[
  ['groups','layers','Quản lý nhóm dạng bài'],
  ['tasks','task','Tạo và quản lý phiên AI hoặc nhập thủ công'],
  ['knowledge','book','Công thức, định nghĩa, lý thuyết'],
  ['methods','idea','Phương pháp chuẩn và giải nhanh'],
  ['review','shield','Kiểm tra tính hợp lệ'],
  ['logs','history','Phiên bản, chi phí và nhật ký'],
];
const fields={groups:{subject:'Môn thi',topic:'Chủ đề',foundation:'Kiến thức nền tảng',title:'Dạng bài',variant:'Biến thể',notes:'Ghi chú'},
  knowledge:knowledgeFields,methods:methodFields,experiments:experimentFields};
const actions=(...children)=>'<div class="research-actions">'+children.join('')+'</div>';
const form=html=>'<form class="research-form">'+html+'</form>';
const full=html=>'<div class="research-wide">'+html+'</div>';
const ids=text=>String(text||'').split(/[\s,]+/).filter(Boolean);
const $=(root,action)=>root.querySelector('[data-action="'+action+'"]');
const dollar=value=>value==null?'Chưa có số liệu':Number(value).toFixed(6)+' USD';
const apiRoot='https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/';
const errors={'provider-busy':'Nhà cung cấp đang xử lý một phiên.','budget-exceeded':'Đã đạt giới hạn ngân sách hoặc số phiên.',
  'invalid-stage':'Nhiệm vụ đã đổi trạng thái hoặc mô hình.','invalid-sources':'Câu nguồn đã đổi phiên bản hoặc rời tập Research.',
  'provider-configuration':'Bước 2 chưa có kết nối. Kiểm tra nhà cung cấp trong Quản lý → API AI.',
  'provider-pricing':'Thiếu giá của mô hình Bước 2. Kiểm tra trong Quản lý → API AI.',
  'provider-changed':'Nhà cung cấp Bước 2 đã đổi. Mở lại nhiệm vụ để kiểm tra cấu hình.',
  'ai-config-key':'Worker chưa mở được khóa đã lưu trong Quản lý → API AI.'};
const researchProviders={claude:'Claude / Anthropic',openai:'ChatGPT / OpenAI',teamsoclo:'TeamSoclo / GPT'};
const connectedRoles={researcher:'AI nghiên cứu',independent:'AI giải độc lập',critic:'AI phản biện nghiên cứu'};
async function api(action,body) {
  const user=getCurrentUser();
  if(!user)throw Error('Phiên đăng nhập đã hết hạn.');
  const token=await user.getIdToken();
  if(getCurrentUser()!==user)throw Error('Tài khoản đã thay đổi.');
  const response=await fetch(apiRoot+action,{method:body?'POST':'GET',
    headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(42000),cache:'no-store'});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data?.ok)throw Error(errors[data?.error]||'API nghiên cứu chưa khả dụng.');
  return data.result;
}

export function mountPhase2(container,dialogs,section,{alive,preselected=[],go}) {
  const store=phase2Store();
  let token=0;
  const view=section==='research'?null:section;
  const heading=view?labels[view]:'Phòng nghiên cứu V-ACT';
  const icon=menu.find(([key])=>key===view)?.[1] || 'flask';
  container.innerHTML='<section class="research-panel research-center">'+
    (view?'<button type="button" class="research-back" data-back>← Trung tâm nghiên cứu</button>':'')+
    '<header class="research-panel-heading"><h2><span class="research-panel-icon">'+researchIcon(icon)+'</span>'+esc(heading)+'</h2>'+
    (!view&&getAccountAccess()?.owner?'<a class="btn btn-soft btn-sm" href="#/admin?tab=vact-ai">API AI</a>':'')+
    '</header><div data-phase2-body></div><p class="research-status" data-phase2-status role="status"></p></section>';
  container.querySelector('[data-back]')?.addEventListener('click',()=>go('research'));
  const body=container.querySelector('[data-phase2-body]'), notice=container.querySelector('[data-phase2-status]');
  const show=(message,error=false)=>status(notice,message,error);
  const report=error=>show(error.message||'Không tải được dữ liệu.',true);
  function bind(root,handlers,target=notice) {
    root.addEventListener('click',async event=>{
      const el=event.target.closest('[data-action]');
      const action=el&&handlers[el.dataset.action];
      if(!action||el.disabled)return;
      el.disabled=true;
      try {await action(el);}
      catch(error){status(target,error.message,true);}
      finally{el.disabled=false;}
    });
  }
  function openRecord(kind,old=null,seed={},links={}) {
    const linkFields=kind==='experiments'?'':full(field('relatedQuestionIds','Mã câu hỏi liên quan',(links.relatedQuestionIds||old?.relatedQuestionIds||[]).join(', '),{max:6000})+
      field('requiredKnowledgeIds','Mã kiến thức tiên quyết',(old?.requiredKnowledgeIds||[]).join(', '),{max:6000})+
      (kind==='methods'?field('problemTypeIds','Mã các dạng bài bổ sung',(old?.problemTypeIds||[]).join(', '),{max:6000}):''));
    const node=dialog(dialogs,old?'Sửa bản ghi':labels[kind],form(
      Object.entries(fields[kind]).map(([key,label])=>field(key,label,old?.[key]||seed[key]||'',
        {type:'textarea',wide:true,max:5000,required:key==='title'})).join('')+linkFields+
      (kind==='knowledge'?full('<div data-formula class="research-math"></div>'):'')+full(saveButton('Lưu bản ghi'))));
    if(kind==='knowledge') {
      const input=node.querySelector('[name="formula"]'),target=node.querySelector('[data-formula]');
      const paint=()=>{target.replaceChildren();void renderMath(target,input.value.trim());};
      input.oninput=paint; paint();
    }
    submit(node,async data=>{
      const values=Object.fromEntries(Object.keys(fields[kind]).map(key=>[key,data[key]]));
      const relation=kind==='experiments'?links:{...old,...links,relatedQuestionIds:ids(data.relatedQuestionIds),
        requiredKnowledgeIds:ids(data.requiredKnowledgeIds),problemTypeIds:ids(data.problemTypeIds)};
      await store.saveRecord(kind,values,old,relation);
      node.close(); if(alive()) {show('Đã lưu phiên bản.');await renderList();}
    });
  }
  async function history(kind,row) {
    const items=await store.history(kind,row.id);
    if(!alive())return;
    const node=dialog(dialogs,'Lịch sử phiên bản',items.length?
      '<ul class="research-list">'+items.map((item,index)=>'<li>'+esc('Phiên bản '+item.version+' · '+item.updatedAt)+
        button('Tải JSON','revision','data-index="'+index+'"')+'</li>').join('')+'</ul>':'<p>Chưa có phiên bản cũ.</p>');
    bind(node,{revision:el=>saveJson(items[Number(el.dataset.index)],'phien-ban')},node.querySelector('.research-status'));
  }
  function regroup(row,split) {
    const node=dialog(dialogs,split?'Tách nhóm':'Hợp nhất nhóm',form(
      full(field('target','Mã nhóm đích','',{required:true}))+
      (split?full(field('moving','Mã câu cần chuyển','',{type:'textarea',max:6000,required:true})):full('<p>Toàn bộ câu chuyển sang nhóm đích. Nhóm nguồn được lưu trữ.</p>'))+
      full(saveButton('Xác nhận'))));
    submit(node,async d=>{
      const target=await store.get('groups',d.target.trim());
      if(!target)throw Error('Không tìm thấy nhóm đích.');
      await store.regroup(target,row,ids(d.moving),split);
      node.close(); if(alive()) await renderList();
    });
  }
  function recordDetails(kind,row) {
    const node=dialog(dialogs,row.title||labels[kind],block('Mã',row.id)+
      Object.entries(fields[kind]).map(([key,label])=>block(label,row[key])).join('')+
      block('Câu hỏi liên quan',row.relatedQuestionIds?.join(', '))+block('Kiến thức tiên quyết',row.requiredKnowledgeIds?.join(', '))+
      block('Phiên bản phương pháp',row.methodVersion)+block('Xác minh',row.verificationStatus?'Đề xuất, chờ kiểm chứng':'')+
      (kind==='knowledge'?'<div data-math class="research-math"></div>':''));
    if(kind==='knowledge')void renderMath(node.querySelector('[data-math]'),row.formula);
    if(kind==='methods') {
      const link=document.createElement('button');
      link.type='button';
      link.className='btn btn-soft btn-sm';
      link.textContent='Xem đề nghị nghiên cứu lại';
      node.querySelector('.research-dialog-body').append(link);
      link.onclick=async()=>{
        try {
          const {experimentStore}=await import('../phase3/store.js');
          const found=await experimentStore().feedbackFor(row.id);
          const details=dialog(dialogs,'Phản hồi thực nghiệm',found.rows.length?
            '<pre class="research-text">'+esc(JSON.stringify(found.rows,null,2))+'</pre>':
            '<p>Chưa có đề nghị nghiên cứu lại.</p>');
          if(found.rows.length) {
            const download=document.createElement('button');
            download.type='button';download.className='btn btn-soft';download.textContent='Tải phản hồi JSON';
            download.onclick=()=>saveJson(found.rows,'phan-hoi-thuc-nghiem');
            details.querySelector('.research-dialog-body').append(download);
          }
        } catch(error){status(node.querySelector('.research-status'),error.message,true);}
      };
      const check=dialogAction('Kiểm định thủ công',()=>{node.close();return go('validation',{methodId:row.id,methodVersion:row.version});});
      const feedback=dialogAction('Phản hồi kiểm định Bước 4',async()=>{
        const {validationRequest}=await import('../phase4/client.js?v=phase4');
        const returns=await validationRequest('returns',{step:2,methodId:row.id});
        const details=dialog(dialogs,'Phản hồi kiểm định Bước 4',returns.length
          ?returns.map(item=>block('Phiên bản '+item.methodVersion,item.reason)+block('Vấn đề cần xử lý',item.blockingIssues?.join('\n'))).join('')
          :'<p>Chưa có yêu cầu nghiên cứu lại.</p>');
        if(returns.length)details.querySelector('.research-dialog-body').append(dialogAction('Tải phản hồi JSON',
          ()=>saveJson(returns,'phan-hoi-kiem-dinh')));
      });
      node.querySelector('.research-dialog-body').append(check,feedback);
      function dialogAction(label,run) {
        const control=document.createElement('button');
        control.type='button';control.className='btn btn-soft btn-sm';control.textContent=label;
        control.onclick=async()=>{
          control.disabled=true;
          try {await run();}
          catch(error){status(node.querySelector('.research-status'),error.message,true);}
          finally {control.disabled=false;}
        };
        return control;
      }
    }
  }
  async function makeTask() {
    const groups=await store.page('groups');
    if(!alive())return;
    const valid=preselected.filter(eligible);
    const node=dialog(dialogs,'Tạo nhiệm vụ nghiên cứu',form(
      field('title','Tên nhiệm vụ','',{required:true,max:240})+field('groupId','Nhóm dạng bài','',{options:Object.fromEntries(groups.rows.filter(r=>!r.archived).map(r=>[r.id,r.title]))})+
      full(actions(button('Dùng câu trong nhóm','group-sources','disabled')))+
      field('objective','Mục tiêu','',{type:'textarea',wide:true,max:1000})+
      field('questions','Mã câu từ một hoặc nhiều bộ đề',valid.map(row=>row.id).join(', '),{type:'textarea',wide:true,max:6000,required:true})+
      field('mode','Cách chạy','manual',{options:{manual:'Thủ công',claude:'API AI'}})+
      field('model','Mô hình từ API AI','',{max:100})+field('budget','Tổng ngân sách USD','0',{type:'number'})+
      field('maxTokens','Token đầu ra mỗi vai trò','1800',{type:'number'})+field('batch','Số câu tối đa mỗi lô','4',{type:'number'})+
      full('<p>Chọn câu thuộc tập Research trong Kho đề thi. Có thể chọn từ nhiều bộ đề rồi bấm “Nghiên cứu các câu đã chọn”.</p>')+
      full(actions(button('Xem trước dữ liệu','preview'),saveButton('Tạo nhiệm vụ')))+full('<pre class="research-text" data-preview hidden></pre>')));
    node.querySelector('[name="budget"]').step='0.000001';
    const taskForm=node.querySelector('form');
    const modelField=taskForm.elements.model;
    modelField.readOnly=true;
    modelField.closest('label').hidden=true;
    taskForm.elements.mode.onchange=()=>{
      modelField.value='';
      modelField.closest('label').hidden=taskForm.elements.mode.value!=='claude';
    };
    const message=node.querySelector('.research-status'), preview=node.querySelector('[data-preview]');
    const groupSources=$(node,'group-sources');
    const selectedGroup=()=>groups.rows.find(row=>row.id===taskForm.elements.groupId.value);
    taskForm.elements.groupId.onchange=()=>{groupSources.disabled=!selectedGroup()?.relatedQuestionIds?.length;};
    let previewId='';
    const resetPreview=()=>{
      previewId='';
      preview.hidden=true;
      preview.textContent='';
    };
    taskForm.addEventListener('input',resetPreview);
    const signature=()=>JSON.stringify([...new FormData(taskForm)]);
    groupSources.onclick=()=>{
      const sources=selectedGroup()?.relatedQuestionIds;
      if (!sources?.length) return;
      taskForm.elements.questions.value=sources.join(', ');
      resetPreview();
      status(message,'Đã dùng danh sách câu từ nhóm. Hãy xem trước để kiểm tra.');
    };
    bind(node,{preview:async()=>{
      const original=signature();
      const config=taskForm.elements.mode.value==='claude'?await api('config'):null;
      if (signature()!==original) return;
      if (config) {
        if(!config.configured)throw Error(errors[config.reason]||errors['provider-configuration']);
        modelField.value=config.taskModel??config.model;
      }
      const data=Object.fromEntries(new FormData(taskForm));
      const snapshot=signature();
      const questions=await store.questions([...new Set(ids(data.questions))].slice(0,61));
      const size=Number(data.batch);
      if(!Number.isInteger(size)||size<1||size>4||!questions.length||questions.length>60)throw Error('Chọn 1–60 câu, mỗi lô từ 1 đến 4 câu.');
      const prompts=splitBatches(questions,size).map(batch=>promptFor('researcher',batch,{},data.objective));
      let footer=prompts.length+' lô. Mỗi vai trò có gói riêng.';
      if(config) {
        const projected=prompts.reduce((sum,prompt)=>sum+estimate(prompt,Math.min(config.maxTokens,Number(data.maxTokens)),config).cost,0);
        footer+=' Ước tính riêng vai trò đầu: '+dollar(projected)+'.';
      }
      if (signature()!==snapshot) return;
      preview.textContent=footer+'\n'+prompts.map(p=>p.text).join('\n');
      preview.hidden=false;
      previewId=snapshot;
    }},message);
    submit(node,async d=>{
      if(signature()!==previewId)throw Error('Hãy xem trước dữ liệu của cấu hình hiện tại.');
      const results=await store.createTasks({ids:ids(d.questions),title:d.title,objective:d.objective,groupId:d.groupId,
        mode:d.mode,model:d.model,budget:Number(d.budget),maxTokens:Number(d.maxTokens),batchSize:Number(d.batch)});
      node.close();
      if(alive()) {show('Đã lưu '+results.length+' lô, '+results.filter(r=>r.existing).length+' lô đã có.');await renderList();}
    });
  }
  function openTask(initial) {
    let task=initial;
    const node=dialog(dialogs,task.title,'<div data-task></div>');
    const target=node.querySelector('[data-task]'), message=node.querySelector('.research-status');
    const transitions={DRAFT:['QUEUED','CANCELLED'],QUEUED:['RESEARCHING','CANCELLED'],RESEARCHING:['CANCELLED'],
      INDEPENDENT_SOLVING:['CANCELLED'],REVIEWING:['CANCELLED'],NEEDS_REVISION:['QUEUED','ARCHIVED','CANCELLED'],
      FAILED:['QUEUED','ARCHIVED','CANCELLED'],READY_FOR_EXPERIMENT:['NEEDS_REVISION','ARCHIVED'],CANCELLED:['ARCHIVED']};
    const labels={QUEUED:'Đưa vào hàng đợi',RESEARCHING:'Bắt đầu nghiên cứu',NEEDS_REVISION:'Yêu cầu nghiên cứu lại',
      CANCELLED:'Hủy nhiệm vụ',ARCHIVED:'Lưu trữ'};
    const refresh=async()=>{task=await store.get('tasks',task.id);paint();await renderList();};
    async function packet(requestedRole) {
      const current=await store.get('tasks',task.id);
      if(!current||current.version!==task.version||current.paused||!roles[current.status])throw Error('Nhiệm vụ đã thay đổi. Hãy tải lại.');
      const requested=requestedRole||roles[current.status];
      if(!pendingResearchRoles(current).includes(requested))throw Error('Phiên đã hoàn thành hoặc chưa được mở.');
      const source=await store.originals(current);
      return {...promptFor(requested,source,current.result,current.objective),attachmentIds:[...new Set(source.flatMap(q=>q.attachmentIds))]};
    }
    function paint() {
      const role=roles[task.status], pending=pendingResearchRoles(task), result=task.result||{};
      const roleLabels=task.mode==='manual'?researchRoles:connectedRoles;
      const roleAttr=key=>'data-role="'+key+'"';
      target.innerHTML='<ol class="research-task-roles" aria-label="Các phiên nghiên cứu">'+Object.entries(roleLabels).map(([key,label])=>
        '<li'+(key===role?' aria-current="step"':'')+'><strong>'+esc(label)+'</strong><small>'+
        (result[key]?'Đã lưu':pending.includes(key)?'Có thể thực hiện':'Chờ')+'</small></li>').join('')+'</ol>'+
        block('Trạng thái',states[task.status]+(task.paused?' · Tạm dừng':''))+
        block('Lô và phiên bản','Lô '+task.batch+'/'+task.batches+' · Lượt '+task.attempt+' · Bản '+task.version)+
        block('Mục tiêu',task.objective)+block('Ngân sách lô / đã giữ hoặc ghi nhận',dollar(task.budget)+' / '+dollar(task.spent||0))+
        block('Nguồn',task.sources.map(q=>q.id+' v'+q.version).join(', '))+
        block('Phân loại',task.classification?.map(item=>[item.subject,item.topic,item.subtopic,item.pattern,item.knowledge].filter(Boolean).join(' · ')).join('\n'))+
        block('Lỗi phiên gần nhất',task.lastError)+block('Token và chi phí do nhà cung cấp trả về',task.usage?JSON.stringify(task.usage,null,2):'')+
        actions(...(transitions[task.status]||[]).map(to=>button(labels[to],'state','data-state="'+to+'"')),
          ...((role||task.status==='QUEUED')?[button(task.paused?'Tiếp tục':'Tạm dừng',task.paused?'resume':'pause')]:[]),
          button('Tải lại','reload'),button('Phiên bản','history'))+
        (pending.length?actions(button('Xem gói','preview'))+
          (task.mode==='manual'?pending.map(key=>'<section><h4>'+esc(researchRoles[key])+'</h4>'+actions(
            button('Xuất gói JSON','json',roleAttr(key)),
            button(key==='independent'?'Xuất prompt giải độc lập':'Xuất prompt','text',roleAttr(key)),
            button('Nhập kết quả JSON','import',roleAttr(key)))+'</section>').join(''):
            actions(...pending.map(key=>button('Chạy '+roleLabels[key],'paid',roleAttr(key)))))+
          '<pre class="research-text" data-packet></pre><div data-original-assets class="research-attachments"></div>':'')+
        Object.entries(result).map(([key,val])=>'<details><summary>'+esc(roleLabels[key])+'</summary>'+
          '<pre class="research-text">'+esc(JSON.stringify(val,null,2))+'</pre></details>').join('')+
        (result.researcher?actions(button('Lưu kiến thức đề xuất','save-knowledge'),
          ...(task.status==='READY_FOR_EXPERIMENT'
            ?[button('Hàng đợi thực nghiệm','experiments'),
              ...(!task.classification?[button('Lưu phương pháp đề xuất','save-methods')]:[])]
            :[button('Lưu phương pháp đề xuất','save-methods')])):'');
    }
    function suggested(kind) {
      const rows=task.result?.researcher?.[kind]||[];
      const picker=dialog(dialogs,labelsFor(kind),rows.length?rows.map((row,i)=>
        '<p>'+esc(row.title)+' '+button('Mở bản đề xuất','pick','data-index="'+i+'"')+'</p>').join(''):'<p>Phiên này chưa đề xuất bản ghi.</p>');
      bind(picker,{pick:el=>{
        const seed=rows[Number(el.dataset.index)];
        picker.close();
        openRecord(kind,null,kind==='methods'?{...seed,reviewResults:task.result?.critic?.assessment||''}:seed,
          {researchRunIds:[task.id],relatedQuestionIds:task.sources.map(row=>row.id)});
      }},picker.querySelector('.research-status'));
    }
    bind(node,{
      state:async el=>{
        if(el.dataset.state==='CANCELLED'&&!window.confirm('Hủy nhiệm vụ này?'))return;
        task=await store.mutate(task,'transition',el.dataset.state);paint();await renderList();
      },
      pause:async()=>{task=await store.mutate(task,'pause');paint();await renderList();},
      resume:async()=>{task=await store.mutate(task,'resume');paint();await renderList();},
      reload:refresh,history:()=>history('tasks',task),
      preview:async()=>{const data=await packet();target.querySelector('[data-packet]').textContent=data.system+'\n\n'+data.text;await showAssets(researchStore(),target.querySelector('[data-original-assets]'),data.attachmentIds);},
      json:async el=>saveJson({taskId:task.id,role:el.dataset.role,...await packet(el.dataset.role)},'goi-nghien-cuu-'+el.dataset.role),
      text:async el=>{
        const p=await packet(el.dataset.role);
        download(new Blob([p.system+'\n\n'+p.text],{type:'text/plain'}),'prompt-'+el.dataset.role+'.txt');
      },
      experiments:()=>{node.close();return go('lab','pending');},
      import:el=>{
        const selectedRole=el.dataset.role;
        const editor=dialog(dialogs,'Nhập kết quả '+researchRoles[selectedRole],
          '<p>Dán kết quả JSON hoặc chọn tệp. Kết quả được lưu ở trạng thái đề xuất.</p>'+
          form(full('<label><span>Tệp JSON</span><input name="file" type="file" accept=".json,application/json"></label>')+
            field('result','Kết quả JSON','',{type:'textarea',wide:true,max:maxResultBytes})+full(saveButton('Kiểm tra và lưu'))));
        submit(editor,async(data,f)=>{
          const file=f.elements.file.files[0];
          if(file?.size>maxResultBytes)throw Error('Tệp kết quả quá lớn.');
          const parsed=JSON.parse(file?await file.text():data.result);
          task=await store.mutate(task,'import',parsed,selectedRole);
          editor.close();paint();await renderList();
        });
      },
      paid:async el=>{
        const config=await api('config');
        if(!config.configured)throw Error(errors[config.reason]||errors['provider-configuration']);
        if((config.taskModel??config.model)!==task.model)throw Error('Nhiệm vụ dùng mô hình khác. Kiểm tra nhà cung cấp trong Quản lý → API AI.');
        const guess=estimate(await packet(el.dataset.role),Math.min(config.maxTokens,task.maxTokens),config);
        if(!window.confirm('Cho phép gọi '+(researchProviders[config.provider]||'AI')+'? Ước tính '+dollar(guess.cost)+', ngân sách lô '+dollar(task.budget)+'.'))return;
        await api('run',{id:task.id,version:task.version,allowPaid:true,role:el.dataset.role,provider:config.provider});await refresh();
      },
      'save-knowledge':()=>suggested('knowledge'),'save-methods':()=>suggested('methods'),
    },message);
    paint();
  }
  const labelsFor=kind=>labels[kind];
  async function renderList() {
    if(!alive()||!view)return;
    const run=++token, kind=view==='review'?'tasks':view;
    body.innerHTML='<p role="status">Đang tải…</p>';
    const rows=await store.page(kind);
    if(run!==token||!alive())return;
    body.innerHTML=(kind==='tasks'&&view!=='review'?actions(button('Tạo nhiệm vụ','create')):
      ['groups','knowledge','methods'].includes(kind)?actions(button('Tạo bản ghi','new')):'')+
      '<ul class="research-list" data-phase2-rows></ul>'+button('Trang sau','more',rows.cursor?'':'hidden');
    const lookup=new Map(), list=body.querySelector('[data-phase2-rows]');
    function append(items) {
      for(const row of items) {
        if(view==='review'&&!row.result?.critic&&row.status!=='REVIEWING')continue;
        lookup.set(row.id,row);
        const element=document.createElement('li');
        const title=row.title||row.operation||row.methodId||row.id;
        const key='data-id="'+esc(row.id)+'"';
        element.innerHTML='<div><strong>'+esc(title)+'</strong><small>'+
          esc(row.status?states[row.status]||row.status:row.archived?'Đã lưu trữ':row.details||row.id)+'</small></div>'+
          (kind==='logs'?'<small>'+esc(row.updatedAt)+'</small>':actions(button('Mở','open',key),button('Phiên bản','version',key),
            ...(['groups','knowledge','methods'].includes(kind)?[button('Sửa','edit',key)]:[]),
            ...(kind==='groups'&&!row.archived?[button('Tách','split',key),button('Hợp nhất','merge',key)]:[]),
            ...(kind==='methods'?[button('Đưa vào hàng đợi','queue',key)]:[])));
        list.append(element);
      }
    }
    append(rows.rows);
    const empty=document.createElement('p'); empty.textContent='Chưa có bản ghi trên trang này.';
    if(!lookup.size)list.after(empty);
    let cursor=rows.cursor;
    const handle=el=>lookup.get(el.dataset.id);
    bind(body.querySelector('ul'),{
      open:el=>kind==='tasks'?openTask(handle(el)):recordDetails(kind,handle(el)),
      version:el=>history(kind,handle(el)),edit:el=>openRecord(kind,handle(el)),
      split:el=>regroup(handle(el),true),merge:el=>regroup(handle(el),false),
      queue:el=>{const row=handle(el);openRecord('experiments',null,{formula:'',criteria:''},{methodId:row.id,methodVersion:row.version});},
    });
    if($(body,'create'))$(body,'create').onclick=()=>void makeTask().catch(report);
    if($(body,'new'))$(body,'new').onclick=()=>openRecord(kind);
    $(body,'more').onclick=async event=>{
      const button=event.currentTarget;button.disabled=true;
      try {const next=await store.page(kind,cursor);cursor=next.cursor;append(next.rows);if(lookup.size)empty.remove();button.hidden=!cursor;}
      catch(error){report(error);}finally{button.disabled=false;}
    };
  }
  if(!view) {
    body.innerHTML='<div data-summary role="status">Đang tải thống kê…</div>'+
      '<nav class="research-center-menu" aria-label="Trung tâm nghiên cứu">'+
      menu.map(([key,icon,description])=>'<button type="button" data-view="'+key+'" aria-label="'+esc(labels[key])+'">'+
        '<span class="research-menu-icon">'+researchIcon(icon)+'</span><span><strong>'+esc(labels[key])+'</strong><small>'+
        esc(description)+'</small></span><span class="research-menu-chevron" aria-hidden="true">›</span></button>').join('')+
      '</nav>';
    body.addEventListener('click',event=>{
      const control=event.target.closest('[data-view]');
      if(control)void go(control.dataset.view);
    });
    const overviewLabels={groups:'Dạng bài',methods:'Phương pháp',reviewing:'Đang phản biện',waiting:'Chờ thực nghiệm'};
    void store.counts().then(counts=>{
      if(alive())body.querySelector('[data-summary]').innerHTML=researchMetrics(
        Object.entries(overviewLabels).map(([key,label])=>[label,formatNumber(counts[key])]));
    }).catch(error=>{
      if(alive())status(body.querySelector('[data-summary]'),error.message,true);
    });
  } else void renderList().catch(report);
}
