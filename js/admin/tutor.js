import {escapeHtml as esc} from '../utils.js';
import {tutorRequest} from '../vact/tutor-api.js?v=vact-tutor-5';

const tutorSettings={
  limit:['Kết quả truy xuất tối đa',1,10],maxTokens:['Token đầu ra tối đa',100,4000],
  timeoutMs:['Thời hạn yêu cầu (ms)',3000,30000],dailyCalls:['Lượt API tối đa mỗi ngày',1,100],
  dailyMicros:['Ngân sách tối đa mỗi ngày (µUSD)',0,10000000],inputRate:['Giá đầu vào (USD / triệu token)',0,1000],
  outputRate:['Giá đầu ra (USD / triệu token)',0,1000],
};
const tutorPretty=value=>'<pre class="research-text">'+esc(JSON.stringify(value,null,2))+'</pre>';
const usd=micros=>new Intl.NumberFormat('vi-VN',{style:'currency',currency:'USD',maximumFractionDigits:6}).format(micros/1e6);

export async function renderTutorAdmin(view,alive,owner) {
  view.innerHTML='<section class="admin-panel"><div class="admin-toolbar"><button class="admin-button secondary" type="button" data-refresh>Tải lại</button></div>'+
    '<p role="status" data-status>Đang tải…</p><div data-tutor-admin></div></section>';
  const status=view.querySelector('[data-status]'), host=view.querySelector('[data-tutor-admin]');
  const refresh=view.querySelector('[data-refresh]');
  let serial=0;
  function notice(message,error=false) {
    if(!alive())return;
    status.textContent=message;
    status.classList.toggle('admin-error',error);
  }
  async function load() {
    const ticket=++serial;
    refresh.disabled=true;
    try {
      const data=await tutorRequest('admin');
      if(!alive()||ticket!==serial)return;
      paint(data);
      notice('');
    } catch(error) {
      if(ticket===serial)notice(error.message,true);
    } finally {
      if(ticket===serial)refresh.disabled=false;
    }
  }
  refresh.onclick=load;
  function paint(data) {
    const {config}=data;
    const uses=new Map();
    for(const row of data.events)for(const id of row.methodIds)uses.set(id,(uses.get(id)||0)+1);
    const form='<form data-config class="research-form">'+
      '<label class="research-check"><input name="connected" type="checkbox" '+(config.connected?'checked':'')+'> Cho phép yêu cầu AI có kết nối</label>'+
      '<label><span>Mô hình tại nhà cung cấp đang chọn</span><input name="model" maxlength="100" value="'+esc(config.model)+'"></label>'+
      Object.entries(tutorSettings).map(([key,[label,min,max]])=>'<label><span>'+esc(label)+'</span><input name="'+key+'" type="number" required min="'+min+'" max="'+max+'" step="'+(key.endsWith('Rate')?'any':'1')+'" value="'+esc(config[key])+'"></label>').join('')+
      '<label class="research-wide"><span>Hướng dẫn trình bày bổ sung</span><textarea name="promptNote" maxlength="1600">'+esc(config.promptNote)+'</textarea></label>'+
      '<button type="submit" class="admin-button">Lưu cấu hình</button></form>';
    host.innerHTML='<dl class="research-metrics"><div><dt>Phiên bản tri thức đang hiệu lực</dt><dd>'+esc(data.registryCount)+'</dd></div>'+
      '<div><dt>Lượt API hôm nay</dt><dd>'+esc(data.budget.count)+'</dd></div><div><dt>Chi phí đã dùng và đang giữ</dt><dd>'+esc(usd(data.budget.micros))+'</dd></div></dl>'+
      '<details open><summary>Nhà cung cấp, ngân sách và prompt</summary><p>Nhà cung cấp đã chọn '+esc(data.provider||'chưa cấu hình')+
      ' · Prompt '+esc(data.promptVersion)+' · Cấu hình '+esc(config.version)+'</p>'+
      (data.provider && data.providerReady===false ? '<p>Kiểm tra khóa trong <a href="#/admin?tab=vact-ai">API AI</a>, rồi lưu mô hình và ngân sách cho nhà cung cấp đã chọn.</p>' : '')+
      (owner?form:'<p>Trạng thái kết nối '+(config.connected?'đã cho phép':'đã tắt')+'</p>')+'</details>'+
      '<details open><summary>Chẩn đoán một câu hỏi</summary><form data-diagnose class="research-form">'+
      '<label class="research-wide"><span>Đề bài</span><textarea name="text" required maxlength="6000"></textarea></label>'+
      '<label><span>Chế độ</span><select name="mode"><option value="FOUNDATION">Từ gốc</option><option value="STANDARD">Giải chuẩn</option>'+
      '<option value="QUICK">Giải nhanh</option><option value="HINT">Gợi ý</option></select></label>'+
      '<button class="admin-button" type="submit">Kiểm tra bằng quy tắc</button></form><div data-trace></div></details>'+
      '<details><summary>Nhật ký giải bài</summary>'+tutorPretty(data.events)+'</details>'+
      '<details><summary>Sử dụng tri thức trong nhật ký gần đây</summary>'+tutorPretty(Object.fromEntries(uses))+'</details>'+
      '<details><summary>Dạng bài cần nghiên cứu</summary>'+(data.gaps.length?data.gaps.map(row=>
        '<article class="research-panel"><p>'+esc([row.problemType,...row.candidates,row.status].join(' · '))+'</p>'+
        (row.status==='WAITING'?'<form class="research-form" data-gap="'+esc(row.id)+'"><label><span>Ghi chú xem xét</span>'+
          '<input name="note" required maxlength="1600"></label><button type="submit" class="admin-button">Ghi nhận đã xem</button></form>':'')+
        '</article>').join(''):'<p>Chưa có đề xuất.</p>')+'</details>'+
      '<details><summary>Kiểm thử chất lượng</summary><p>Đo kết quả bộ giải và truy xuất trên ca kỹ thuật. Lượt gọi API bằng 0.</p>'+
      '<button class="admin-button secondary" type="button" data-benchmark>Chạy bộ ca kiểm thử</button><div data-benchmark-output></div></details>'+
      '<details open><summary>Phản hồi đã gửi</summary>'+(data.feedback.length?data.feedback.map(row=>
      '<article class="research-panel"><p>'+esc(row.category)+' · '+esc(row.status)+'</p><p>'+esc(row.comment)+'</p>'+
      '<details><summary>Đề bài và lời giải người học đã gửi</summary>'+tutorPretty({question:row.question,result:row.result})+'</details>'+
      (row.status==='WAITING'?'<form class="research-form" data-feedback="'+esc(row.id)+'">'+
        '<label><span>Ghi chú kiểm tra</span><input name="note" required maxlength="1600"></label>'+
        '<label><span>Quyết định</span><select name="status"><option value="REVIEWED">Đã xem xét</option>'+
        (row.result.knowledgeVersionIds.length?'<option value="REQUEST_VALIDATION">Yêu cầu Bước 4 kiểm định lại</option>':'')+
        '</select></label><button type="submit" class="admin-button">Lưu quyết định</button></form>':'')+'</article>').join('')
        :'<p>Chưa có phản hồi.</p>')+'</details>';
    const configForm=host.querySelector('[data-config]');
    if(configForm)configForm.onsubmit=async event=>{
      event.preventDefault();
      const fields=new FormData(configForm);
      const next={connected:fields.has('connected'),model:fields.get('model'),promptNote:fields.get('promptNote')};
      for(const key of Object.keys(tutorSettings))next[key]=Number(fields.get(key));
      await submit(configForm,async()=>{
        await tutorRequest('config',{version:config.version,config:next});
        await load();
      });
    };
    const diagnose=host.querySelector('[data-diagnose]');
    diagnose.onsubmit=async event=>{
      event.preventDefault();
      const data=new FormData(diagnose);
      await submit(diagnose,async()=>{
        const result=await tutorRequest('diagnose',{question:{text:data.get('text'),source:'TEXT'},mode:data.get('mode')});
        if(alive()&&diagnose.isConnected)host.querySelector('[data-trace]').innerHTML=tutorPretty(result);
      });
    };
    for(const form of host.querySelectorAll('[data-feedback]'))form.onsubmit=async event=>{
      event.preventDefault();
      const {status,note}=Object.fromEntries(new FormData(form));
      await submit(form,async()=>{
        await tutorRequest('review-feedback',{id:form.dataset.feedback,status,note});
        await load();
      });
    };
    for(const form of host.querySelectorAll('[data-gap]'))form.onsubmit=async event=>{
      event.preventDefault();
      const note=new FormData(form).get('note');
      await submit(form,async()=>{await tutorRequest('review-gap',{id:form.dataset.gap,note});await load();});
    };
    const benchmark=host.querySelector('[data-benchmark]');
    benchmark.onclick=async()=>{
      benchmark.disabled=true;
      try {
        const results=await tutorRequest('benchmark');
        if(alive()&&benchmark.isConnected)host.querySelector('[data-benchmark-output]').innerHTML=tutorPretty(results);
      } catch(error){notice(error.message,true);}
      finally{benchmark.disabled=false;}
    };
  }
  async function submit(form,run) {
    const button=form.querySelector('[type=submit]');
    if(button.disabled)return;
    button.disabled=true;
    try {
      notice('Đang xử lý…');
      await run();
      notice('');
    } catch(error){notice(error.message,true);}
    finally{button.disabled=false;}
  }
  await load();
}
