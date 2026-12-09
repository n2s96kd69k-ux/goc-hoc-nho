import {escapeHtml as esc} from '../../utils.js';
import {formatNumber,labResult,researchIcon,researchProgress,researchSectionPicker} from '../layouts.js?v=research-studio';
import {block,button,dialog,field,saveButton,saveJson,status,submit} from '../ui.js';
import {experimentStore} from './store.js?v=runtime';
import {countLabels,solvers,strategies,validateSettings} from './protocol.mjs?v=runtime';

const tabs={summary:'Tổng quan',jobs:'Lịch sử',pending:'Hàng đợi Bước 2',counterexamples:'Phản ví dụ',
  feedback:'Nghiên cứu lại',reviews:'Chờ kiểm định Bước 4',retest:'Yêu cầu thực nghiệm lại',config:'Python Engine'};
const state={DRAFT:'Bản nháp',QUEUED:'Đã xếp lịch',RUNNING:'Đang chạy (ghi nhận)',PAUSED:'Tạm dừng (ghi nhận)',
  COMPLETED:'Đã hoàn tất',PASSED:'Vượt tiêu chí',FAILED:'Có lỗi hoặc phản ví dụ',INCONCLUSIVE:'Chưa kết luận',
  UNSUPPORTED:'Chưa hỗ trợ',CANCELLED:'Đã hủy',ERROR:'Lỗi'};
const actions=(...html)=>'<div class="research-actions">'+html.join('')+'</div>';
const form=html=>'<form class="research-form">'+html+'</form>';
const full=html=>'<div class="research-wide">'+html+'</div>';
const code=value=>'<pre class="research-text">'+esc(typeof value==='string'?value:JSON.stringify(value,null,2))+'</pre>';
const action=(root,key)=>root.querySelector('[data-action="'+key+'"]');
const causes=['Sai công thức','Thiếu điều kiện áp dụng','Sai biến đổi đại số','Sai miền xác định','Sai số tính toán',
  'Sai lựa chọn phương pháp','Sai bộ giải đối chứng','Lỗi bộ sinh dữ liệu','Lỗi triển khai','Vượt tài nguyên','Chưa kết luận'];

export function mountLab(root,dialogs,{alive,go,initialTab='summary'}) {
  const store=experimentStore();
  root.innerHTML='<section class="research-panel research-lab">'+
    '<header class="research-panel-heading"><h2><span class="research-panel-icon">'+researchIcon('flask')+'</span>Phòng thực nghiệm V-ACT</h2>'+
    actions('<span class="research-engine-label">'+researchIcon('server')+'Python · Chạy cục bộ</span>',
      button('Tạo thực nghiệm','create','','primary'))+'</header>'+
    '<nav class="research-nav research-lab-nav" aria-label="Thực nghiệm">'+Object.entries(tabs).map(([key,title])=>
      button(title,'tab','data-key="'+key+'"')).join('')+'</nav>'+
    researchSectionPicker(tabs,'Mục thực nghiệm','data-lab-picker')+
    '<div data-lab-body></div><p class="research-status" data-lab-status role="status"></p></section>';
  const body=root.querySelector('[data-lab-body]'),notice=root.querySelector('[data-lab-status]');
  let active=initialTab,run=0,latestJob=null;
  const notify=(text,error=false)=>{if(alive())status(notice,text,error);};
  function bind(node,handlers,output=notice) {
    node.addEventListener('click',async event=>{
      const trigger=event.target.closest('[data-action]');
      const handler=trigger&&handlers[trigger.dataset.action];
      if(!handler||trigger.disabled)return;
      trigger.disabled=true;
      try {await handler(trigger);}
      catch(error){if(output.isConnected)status(output,error.message,true);}
      finally{trigger.disabled=false;}
    });
  }
  async function pickMethod(seed=null,previous=null) {
    const initial=await store.methods();
    if(!alive())return;
    const node=dialog(dialogs,'Tạo thực nghiệm',form(
      field('method','Mã phương pháp',seed?.methodId||previous?.methodId||'',{required:true,max:100})+
      field('version','Phiên bản để kiểm tra',seed?.methodVersion||previous?.methodVersion||'',{type:'number',required:true})+
      full('<label><span>Chọn phương pháp</span><select data-methods aria-label="Chọn phương pháp"><option value="">Chọn từ kho Bước 2</option></select></label>')+
      full(actions(button('Tải thêm phương pháp','more'),button('Tải các phiên bản','versions')))+
      full('<div data-versions></div>')+
      field('candidate','Công thức cần kiểm tra',previous?.candidateExpression||(seed?.formula||''),{type:'textarea',wide:true,max:1200,required:true})+
      field('solver','Bộ giải đối chứng',previous?.referenceSolverId||'expression',{options:solvers,required:true})+
      field('reference','Biểu thức gốc hoặc đối chứng độc lập',previous?.referenceExpression||'',{type:'textarea',wide:true,max:1200})+
      field('condition','Điều kiện áp dụng',previous?.applicabilityConditions||'',{max:1200,wide:true})+
      field('domains','Miền biến (JSON)',JSON.stringify(previous?.variableDomains||{x:{min:'-100',max:'100',step:'1/2'}},null,2),
        {type:'textarea',wide:true,max:6000,required:true})+
      field('preset','Quy mô','10',{options:{10:'10 · Smoke',100:'100 · Quick',1000:'1.000 · Standard',10000:'10.000 · Extended',custom:'Tùy chỉnh'}})+
      field('sampleCount','Số mẫu',String(previous?.sampleCount||Math.min(Number(seed?.samples)||10,20000)),{type:'number',required:true})+
      field('minEvaluated','Số mẫu hợp lệ tối thiểu',String(previous?.acceptanceCriteria?.minEvaluated||Math.min(Number(seed?.samples)||10,20000)),{type:'number',required:true})+
      field('seed','Random seed',String(previous?.randomSeed??42),{type:'number',required:true})+
      field('absolute','Sai số tuyệt đối',String(previous?.absoluteTolerance??0),{max:24})+
      field('relative','Sai số tương đối',String(previous?.relativeTolerance??0),{max:24})+
      field('wall','Giây thực nghiệm tối đa',String(previous?.resourceLimits?.wallSeconds??30),{type:'number'})+
      field('cpu','Giây CPU tối đa',String(previous?.resourceLimits?.cpuSeconds??25),{type:'number'})+
      field('memory','Bộ nhớ tối đa (MiB)',String(previous?.resourceLimits?.memoryMiB??512),{type:'number'})+
      field('transform','Số bước biến đổi ước tính',previous?.estimatedSteps??'',{type:'number'})+
      field('calculator','Số thao tác máy tính ước tính',previous?.estimatedCalculatorSteps??'',{type:'number'})+
      full('<fieldset><legend>Chiến lược</legend><div class="research-actions">'+strategies.map(key=>
        '<label class="research-check"><input type="checkbox" name="strategy" value="'+key+'" '+
        ((previous?.testStrategies||['boundary','random']).includes(key)?'checked':'')+'> '+esc(key)+'</label>').join('')+'</div></fieldset>')+
      field('properties','Tính chất, một điều kiện mỗi dòng; dùng biến result',previous?.properties?.join('\n')||'',{type:'textarea',wide:true,max:6000})+
      field('regression','Mẫu hồi quy (mảng JSON)',JSON.stringify(previous?.regressionCases||[]),{type:'textarea',wide:true,max:25000})+
      field('holdout','Mẫu Holdout riêng (mảng JSON)','[]',{type:'textarea',wide:true,max:25000})+
      (seed?.reviewPlan?full(block('Kế hoạch đã phản biện',seed.reviewPlan)):'')+
      (seed?.constraints?full(block('Điều kiện từ đề nghị',seed.constraints)):'')+
      full('<p>Công thức dùng +, −, *, /, ** với số mũ nguyên, sqrt, abs và tên biến. Dùng dấu trừ ASCII khi nhập.</p>')+
      full(saveButton('Lưu nháp'))));
    const inputs=node.querySelector('form').elements;
    const select=node.querySelector('[data-methods]');
    const available=new Map();
    function append(rows) {
      for(const row of rows){available.set(row.id,row);select.add(new Option(row.title+' · v'+row.version,row.id));}
    }
    append(initial.rows);
    let cursor=initial.cursor;
    action(node,'more').hidden=!cursor;
    select.onchange=()=>{
      const selected=available.get(select.value);
      if(!selected)return;
      inputs.method.value=selected.id;
      inputs.version.value=selected.version;
      node.querySelector('[data-versions]').replaceChildren();
    };
    inputs.preset.onchange=()=>{
      if(inputs.preset.value==='custom'||!inputs.preset.value)return;
      inputs.sampleCount.value=inputs.preset.value;
      inputs.minEvaluated.value=inputs.preset.value;
    };
    bind(node,{
      more:async el=>{const result=await store.methods(cursor);cursor=result.cursor;append(result.rows);el.hidden=!cursor;},
      versions:async()=>{
        if(!/^[\w-]{1,100}$/.test(inputs.method.value))throw Error('Nhập mã phương pháp hợp lệ.');
        const found=await store.methodCurrent(inputs.method.value);
        const recent=await store.methodVersions(found);
        const host=node.querySelector('[data-versions]');
        host.replaceChildren();
        const choices=document.createElement('select');
        choices.setAttribute('aria-label','Chọn phiên bản');
        for(const row of recent)choices.add(new Option('Phiên bản '+row.version,row.version));
        choices.onchange=()=>{inputs.version.value=choices.value;};
        inputs.version.value=choices.value;
        host.append(choices);
      },
    },node.querySelector('.research-status'));
    submit(node,async(data,formNode)=>{
      const domains=JSON.parse(data.domains);
      const settings=validateSettings({
        variables:Object.keys(domains),variableDomains:domains,candidateExpression:data.candidate,referenceExpression:data.reference,
        referenceSolverId:data.solver,applicabilityConditions:data.condition,sampleCount:Number(data.sampleCount),
        randomSeed:Number(data.seed),absoluteTolerance:Number(data.absolute),relativeTolerance:Number(data.relative),
        estimatedSteps:data.transform===''?null:Number(data.transform),
        estimatedCalculatorSteps:data.calculator===''?null:Number(data.calculator),
        resourceLimits:{wallSeconds:Number(data.wall),cpuSeconds:Number(data.cpu),memoryMiB:Number(data.memory)},
        acceptanceCriteria:{minEvaluated:Number(data.minEvaluated),minPassRate:1},testStrategies:new FormData(formNode).getAll('strategy'),
        regressionCases:JSON.parse(data.regression),holdoutCases:JSON.parse(data.holdout),properties:data.properties.split('\n').map(x=>x.trim()).filter(Boolean),
      });
      const job=await store.create(data.method,Number(data.version),settings,{queueId:seed?.id||''});
      node.close();
      if(alive()){await render('jobs');await openJob(job);}
    });
  }
  async function openJob(initial) {
    let job=initial,details=await store.report(job), notes={}, handoff=null;
    async function loadHandoff() {
      const outcome=details?.result.outcome;
      const kind=outcome==='FAILED'?'feedback':outcome==='PASSED'?'reviews':null;
      handoff=kind?await store.get(kind,job.id):null;
    }
    await loadHandoff();
    if(details) notes=Object.fromEntries((await store.annotations(job.id)).rows.map(item=>[item.index,item.cause+' · '+item.notes]));
    if(!alive())return;
    const node=dialog(dialogs,job.title+' · v'+job.methodVersion,'<div data-job></div>');
    const target=node.querySelector('[data-job]'), output=node.querySelector('.research-status');
    const repaint=async()=>{
      job=await store.get('jobs',job.id);
      details=await store.report(job);
      await loadHandoff();
      paint();
    };
    function paint() {
      const info=details?.result;
      const moves={DRAFT:['QUEUED','CANCELLED'],QUEUED:['RUNNING','CANCELLED'],RUNNING:['PAUSED','CANCELLED'],PAUSED:['RUNNING','CANCELLED']};
      const labels={QUEUED:'Xếp lịch',RUNNING:'Ghi nhận đang chạy',PAUSED:'Ghi nhận tạm dừng',CANCELLED:'Hủy trên web'};
      target.innerHTML=block('Trạng thái',state[job.status]+(info?' · '+state[info.outcome]:''))+
        block('Mã thực nghiệm',job.id)+block('Mẫu và seed',job.sampleCount+' · '+job.randomSeed)+
        block('Nguồn',info?'Báo cáo cục bộ · Chưa xác thực':'Phiên Python cục bộ. Tiến độ và heartbeat theo dõi ở CLI.')+
        actions(button('Tải gói JSON','bundle'),button('Nhật ký','logs'),
          ...(!info?[button('Xem tiến độ từ checkpoint','progress')]:[]),...(moves[job.status]||[]).map(value=>button(labels[value],'move','data-state="'+value+'"')),
          ...(['QUEUED','RUNNING','PAUSED','CANCELLED'].includes(job.status)&&!info?[button('Nhập báo cáo','import')]:[]))+
        (info?labResult(info,job)+'<details class="research-extra-counts"><summary>Số liệu chi tiết</summary><div class="research-cards">'+Object.entries(countLabels).map(([key,label])=>
          '<div><strong>'+info.counts[key]+'</strong><span>'+esc(label)+'</span></div>').join('')+'</div></details>'+
          block('Ký hiệu',info.symbolic.status+' · '+info.symbolic.method)+block('Thời gian xử lý trên máy',info.elapsedSeconds.toFixed(2)+' giây')+
          '<details><summary>Độ bao phủ, benchmark và giới hạn</summary>'+code({coverage:info.coverage,benchmark:info.benchmark,
            assumptions:info.symbolic.assumptions,limitations:info.limitations})+'</details>'+
          actions(button('Xuất báo cáo JSON','report'),button('Chạy lại phiên bản','rerun'),
            ...(info.outcome==='FAILED'?[handoff?button('Mở phản hồi Bước 2','follow-feedback'):button('Đề nghị nghiên cứu lại','feedback')]:[]),
            ...(info.outcome==='PASSED'?[handoff?button('Mở hàng đợi Bước 4','follow-review'):button('Đưa vào Bước 4','review')]:[]))+
          info.counterexamples.map((item,i)=>'<details><summary>Phản ví dụ '+(i+1)+' · '+esc(item.strategy)+'</summary>'+
            code(item)+actions(button('Tải ca để chạy lại','case','data-index="'+i+'"'),button('Ghi chú nguyên nhân','note','data-index="'+i+'"'))+
            block('Ghi chú',notes[i]||'')+'</details>').join(''):'');
    }
    function readReport() {
      const importer=dialog(dialogs,'Nhập báo cáo Python',form(full('<label><span>Tệp báo cáo JSON</span>'+
        '<input name="report" type="file" accept=".json,application/json" required></label>')+full(saveButton('Kiểm tra và lưu'))));
      submit(importer,async(_,formNode)=>{
        const file=formNode.elements.report.files[0];
        if(!file||file.size>1000000)throw Error('Tệp phải là JSON, tối đa 1 MB.');
        job=await store.importReport(job,JSON.parse(await file.text()));
        importer.close();
        await repaint();
        if(alive())await render(active);
      });
    }
    function transfer(kind) {
      const modal=dialog(dialogs,kind==='feedback'?'Chuyển lại Bước 2':'Đưa vào hàng đợi Bước 4',form(full(
        field('notes','Ghi chú', '',{type:'textarea',wide:true,max:2000})+saveButton('Lưu đề nghị'))));
      submit(modal,async data=>{
        await store.transfer(job,kind,data.notes);
        modal.close();
        status(output,'Đã lưu đề nghị.');
      });
    }
    function progress() {
      const panel=dialog(dialogs,'Tiến độ Python cục bộ',
        '<label><span>Checkpoint cục bộ</span><input type="file" accept=".json,application/json"></label>'+
        '<div data-counts></div>');
      const input=panel.querySelector('input');
      input.onchange=async()=>{
        try {
          const file=input.files[0];
          if(!file||file.size>8000000)throw Error('Checkpoint tối đa 8 MB.');
          const saved=JSON.parse(await file.text());
          const counts=saved.data?.result?.counts;
          if(saved.checksum!==job.packageChecksum||saved.engineVersion!=='1.0.0'||!Number.isFinite(Date.parse(saved.heartbeat))||
             !counts||!Number.isSafeInteger(counts.unique)||counts.unique<0||counts.unique>job.sampleCount||
             !Number.isSafeInteger(counts.evaluated)||counts.evaluated<0||counts.evaluated>counts.unique)throw Error('Checkpoint chưa có tiến độ hoặc không thuộc gói này.');
          panel.querySelector('[data-counts]').innerHTML=researchProgress(counts.unique,job.sampleCount)+block('Ca duy nhất đã xử lý',counts.unique+' / '+job.sampleCount)+
            block('Ca đã đánh giá',String(counts.evaluated))+block('Heartbeat của tệp cục bộ',saved.heartbeat)+
            block('Nguồn','Checkpoint do quản trị viên chọn, chưa xác thực.');
        } catch(error){status(panel.querySelector('.research-status'),error.message,true);}
      };
    }
    bind(node,{
      bundle:()=>saveJson(job.package,'thuc-nghiem-'+job.id),progress,
      logs:async()=>{
        const logs=await store.logs(job.id);
        if(!alive())return;
        dialog(dialogs,'Nhật ký thực nghiệm',logs.rows.length?'<ul class="research-list">'+
          logs.rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(row=>'<li>'+esc(row.operation+' · '+row.createdAt)+
            ' '+esc(row.details)+'</li>').join('')+'</ul>':'<p>Chưa có nhật ký.</p>');
      },
      move:async el=>{job=await store.transition(job,el.dataset.state);paint();if(alive())await render(active);},
      import:readReport,report:()=>saveJson(details.file,'bao-cao-'+job.id),
      feedback:()=>transfer('feedback'),review:()=>transfer('reviews'),
      'follow-feedback':()=>{node.close();return render('feedback');},
      'follow-review':()=>{node.close();return go('validation',{jobId:job.id});},
      case:el=>{const input=details.result.counterexamples[Number(el.dataset.index)];saveJson(input.minimalInputs||input.inputs,'ca-kiem-thu-'+job.id);},
      rerun:async()=>{
        const snapshot=await store.packageData(job);
        const regressions=details.result.counterexamples.filter(row=>row.strategy!=='holdout').map(row=>row.minimalInputs||row.inputs);
        return pickMethod(null,{...snapshot.settings,methodId:job.methodId,methodVersion:job.methodVersion,holdoutCases:[],
          randomSeed:(snapshot.settings.randomSeed+1) % 4294967296,regressionCases:regressions,testStrategies:[...new Set(['boundary','random',...(regressions.length?['regression']:[])])]});
      },
      note:el=>{
        const i=Number(el.dataset.index);
        const detail=dialog(dialogs,'Nguyên nhân phản ví dụ',form(
          field('cause','Phân loại','Chưa kết luận',{options:Object.fromEntries(causes.map(x=>[x,x]))})+
          field('notes','Ghi chú','',{type:'textarea',wide:true,max:2000})+full(saveButton('Lưu ghi chú'))));
        submit(detail,async data=>{await store.annotate(job,details.file,i,data.cause,data.notes);notes[i]=data.cause+' · '+data.notes;detail.close();paint();});
      },
    },output);
    paint();
  }
  async function render(tab) {
    active=tab;
    root.querySelector('[data-lab-picker]').value=tab;
    const ticket=++run;
    root.querySelectorAll('[data-action="tab"]').forEach(item=>item.setAttribute('aria-current',item.dataset.key===tab?'page':'false'));
    body.innerHTML='<p role="status">Đang tải…</p>';
    if(tab==='retest') {
      const {validationRequest}=await import('../phase4/client.js?v=phase4');
      const requests=await validationRequest('returns',{step:3});
      if(!alive()||ticket!==run)return;
      body.innerHTML=requests.length?'<ul class="research-list">'+requests.map(item=>'<li><div><strong>'+
        esc(item.title)+' · v'+esc(item.methodVersion)+'</strong><small>'+esc(item.reason)+'</small></div>'+
        button('Tạo thực nghiệm bổ sung','retest','data-id="'+esc(item.id)+'"')+'</li>').join('')+'</ul>':
        '<p>Chưa có yêu cầu thực nghiệm lại từ Bước 4.</p>';
      bind(body.querySelector('ul')||body,{retest:async control=>{
        const item=requests.find(row=>row.id===control.dataset.id);
        const previousId=item.experimentRunIds?.at(-1);
        if(!previousId)return pickMethod({methodId:item.methodId,methodVersion:item.methodVersion});
        const job=await store.get('jobs',previousId);
        const snapshot=await store.packageData(job);
        const report=await store.report(job);
        const regressionCases=report.result.counterexamples.filter(row=>row.strategy!=='holdout').map(row=>row.minimalInputs||row.inputs);
        return pickMethod(null,{...snapshot.settings,methodId:item.methodId,methodVersion:item.methodVersion,holdoutCases:[],
          randomSeed:(snapshot.settings.randomSeed+1)%4294967296,regressionCases,
          testStrategies:[...new Set(['boundary','special','random',...(regressionCases.length?['regression']:[])])]});
      }});
      return;
    }
    if(tab==='config') {
      body.innerHTML='<h3>Python Engine 1.0.0</h3><p>Chạy cục bộ trên Linux, macOS hoặc WSL. Tối đa 20.000 mẫu, 600 giây và 1.024 MiB mỗi tác vụ.</p>'+
        '<ul>'+Object.values(solvers).map(label=>'<li>'+esc(label)+'</li>').join('')+'</ul>'+
        code('python -m pip install -r research_engine/requirements.txt\npython -m research_engine run goi.json --output report.json')+
        '<p><a target="_blank" rel="noopener noreferrer" href="https://github.com/n2s96kd69k-ux/goc-hoc-nho/blob/main/docs/research-phase3.md">Hướng dẫn cài đặt và điều khiển</a></p>';
      return;
    }
    if(tab==='summary') {
      latestJob=null;
      body.innerHTML='<section data-lab-summary><div data-latest-report role="status">Đang tải báo cáo…</div></section>'+
        '<details class="research-all-stats"><summary>Thống kê toàn phòng</summary><div data-lab-totals role="status">Đang tải thống kê…</div></details>';
      const current=()=>alive()&&ticket===run;
      const totals=body.querySelector('[data-lab-totals]');
      void store.counts().then(counts=>{
        if(!current())return;
        const labels={methods:'Phương pháp',remaining:'Chưa có báo cáo',running:'Đang chạy (ghi nhận)',complete:'Nhiệm vụ hoàn tất',
          passed:'Vượt tiêu chí cục bộ',counterexamples:'Có phản ví dụ',inconclusive:'Chưa kết luận'};
        totals.innerHTML='<div class="research-cards">'+Object.entries(labels).map(([key,label])=>
          '<div><strong>'+formatNumber(key==='remaining'?Math.max(0,counts.methods-counts.tested):counts[key])+'</strong><span>'+
          esc(label)+'</span></div>').join('')+'</div>';
      }).catch(error=>{if(current())status(totals,error.message,true);});
      const host=body.querySelector('[data-latest-report]');
      try {
        const latest=await store.latestReport();
        if(!current())return;
        latestJob=latest?.job||null;
        host.innerHTML=labResult(latest?.result,latestJob,true)+(latestJob?actions(button('Mở báo cáo','latest')):'');
      } catch(error) {if(current())status(host,error.message,true);}
      return;
    }
    const kind=tab==='counterexamples'?'jobs':tab;
    const first=tab==='pending'?await store.pending():await store.page(kind);
    if(!alive()||ticket!==run)return;
    const filter=tab==='counterexamples'||tab==='jobs';
    body.innerHTML=(filter?'<form data-filter class="research-form">'+field('method','Lọc mã phương pháp')+
      field('version','Phiên bản','',{type:'number'})+field('topic','Mã chủ đề')+field('type','Mã dạng bài')+
      (tab==='counterexamples'?field('cause','Nguyên nhân','',{options:Object.fromEntries(causes.map(x=>[x,x]))}):'')+
      full(saveButton('Lọc'))+'</form>':'')+'<ul class="research-list"></ul>'+button('Tải thêm','more');
    const list=body.querySelector('ul'),more=action(body,'more');
    let cursor=first.cursor,loaded=first.rows.slice();
    let conditions={};
    function paint() {
      list.replaceChildren();
      for(const row of loaded) {
        if(tab==='counterexamples'&&row.outcome!=='FAILED')continue;
        if(conditions.method&&row.methodId!==conditions.method||conditions.version&&row.methodVersion!==Number(conditions.version)||
          conditions.topic&&row.topicId!==conditions.topic||conditions.type&&row.problemTypeId!==conditions.type)continue;
        const li=document.createElement('li');
        li.innerHTML='<div><strong>'+esc(row.title||row.methodId)+'</strong><small>'+esc('v'+row.methodVersion+' · '+
          (state[row.outcome]||state[row.status]||row.status))+'</small></div>'+
          button(tab==='pending'?'Tạo từ đề nghị':'Mở','item','data-id="'+esc(row.id)+'"');
        list.append(li);
      }
      if(!list.children.length)list.innerHTML='<li>Chưa có mục phù hợp trong kết quả đã tải.</li>';
      more.hidden=!cursor;
    }
    paint();
    if(filter)body.querySelector('form').onsubmit=async event=>{
      event.preventDefault();
      conditions=Object.fromEntries(new FormData(event.target));
      try {
        const next=conditions.cause?await store.byCause(conditions.cause):conditions.method?await store.jobsFor(conditions.method):await store.page('jobs');
        if(conditions.cause) {
          const results=await Promise.all(next.rows.map(row=>store.get('jobs',row.jobId)));
          loaded=[...new Map(results.filter(Boolean).map(row=>[row.id,row])).values()];
        } else loaded=next.rows;
        cursor=next.cursor;
        paint();
      } catch(error){notify(error.message,true);}
    };
    bind(list,{item:async el=>{
      const item=loaded.find(row=>row.id===el.dataset.id);
      if(tab==='pending')return pickMethod(item);
      if(tab==='jobs'||tab==='counterexamples')return openJob(item);
      const detail=dialog(dialogs,tabs[tab],code(item)+actions(button('Tải dữ liệu','download'),
        ...(tab==='feedback'?[button('Mở kho phương pháp Bước 2','methods')]:[button('Mở hồ sơ kiểm định','validation')])));
      bind(detail,{methods:()=>go('methods'),download:async()=>{
        if(tab==='feedback') {
          const source=await store.method(item.methodId,item.methodVersion);
          saveJson({method:source,reportChecksum:item.reportChecksum,counterexamples:item.examples,notes:item.notes},
            'goi-nghien-cuu-thu-cong');
        } else saveJson(item,'du-lieu-'+tab);
      },validation:()=>{detail.close();return go('validation',{jobId:item.jobId||item.id});}},detail.querySelector('.research-status'));
    }});
    more.onclick=async()=>{
      more.disabled=true;
      try {
        const next=tab==='pending'?await store.pending(cursor):conditions.cause?await store.byCause(conditions.cause,cursor)
          :conditions.method?await store.jobsFor(conditions.method,cursor):await store.page(kind,cursor);
        const rows=conditions.cause?await Promise.all(next.rows.map(row=>store.get('jobs',row.jobId))):next.rows;
        loaded=[...new Map([...loaded,...rows.filter(Boolean)].map(row=>[row.id,row])).values()];
        cursor=next.cursor;paint();
      } catch(error){notify(error.message,true);} finally{more.disabled=false;}
    };
  }
  const panel=root.querySelector('section');
  panel.querySelector('[data-lab-picker]').onchange=event=>{
    void render(event.target.value).catch(error=>notify(error.message,true));
  };
  bind(panel,{tab:el=>render(el.dataset.key),create:()=>pickMethod(),latest:()=>{if(latestJob)return openJob(latestJob);}});
  void render(initialTab).catch(error=>notify(error.message,true));
}
