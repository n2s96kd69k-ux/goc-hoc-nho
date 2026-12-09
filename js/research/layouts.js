import {escapeHtml as esc} from '../utils.js';

const paths = {
  flask: 'M9 3h6m-5 0v7l-6 9a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M8 15h8',
  layers: 'm12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5',
  task: 'M8 4h8v3H8zM8 5H5v16h14V5h-3M8 12h8m-8 4h5',
  book: 'M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1v14',
  idea: 'M9 18h6m-5 3h4M8 15a6 6 0 1 1 8 0l-1 3H9l-1-3Z',
  shield: 'm12 3 7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6l7-3Zm-3 9 2 2 4-5',
  history: 'M3 12a9 9 0 1 1 3 7M3 5v7h7m2-5v5l3 2',
  server: 'M4 4h16a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm0 10h16a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM6 7.5h1m-1 10h1',
};

export function researchIcon(name) {
  return '<svg class="research-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + paths[name] + '"/></svg>';
}

const integer = new Intl.NumberFormat('vi-VN');
const percentage = new Intl.NumberFormat('vi-VN',{style:'percent',maximumFractionDigits:2});
export const formatNumber = value => value == null ? '—' : integer.format(value);
export const formatPercent = value => value == null ? '—' : percentage.format(value);

export function researchMetrics(items,attribute='') {
  return '<dl class="research-metrics" '+attribute+'>'+items.map(([label,value]) =>
    '<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>';
}

export const researchRoles={
  researcher:'Claude nghiên cứu',
  independent:'Claude giải độc lập',
  critic:'Claude phản biện nghiên cứu',
};

export function researchWorkflow() {
  return workflow('Quy trình nghiên cứu',[
    [{title:'Kho dữ liệu đề thi — Bước 1',target:'bank'}],
    [{title:'Phân tích và phân loại dạng bài',detail:'Nhận diện kiến thức cần thiết',target:'groups',tone:'muted'}],
    [{title:researchRoles.researcher,detail:'Kiến thức, công thức, phương pháp nhanh'},
     {title:researchRoles.independent,detail:'Đối chiếu lời giải, tìm phương pháp khác'}],
    [{title:researchRoles.critic,detail:'Tìm sai sót, điều kiện và phản ví dụ',target:'review'}],
    [{title:'Kho phương pháp chờ thực nghiệm',detail:'Chưa được phép đưa vào AI giải bài',target:'pending'}],
    [{title:'Bước 3 — Thực nghiệm bằng Python/SymPy',target:'lab',tone:'muted'}],
  ]);
}

export function experimentWorkflow() {
  return workflow('Quy trình thực nghiệm',[
    [{title:'Bước 2 — Kho phương pháp nghiên cứu',detail:'Nhập thủ công từ Claude hoặc tự xây dựng',target:'methods'}],
    [{title:'Python tạo dữ liệu thực nghiệm',detail:'100 – 1.000 – 10.000 trường hợp',target:'create',tone:'muted'}],
    [{title:'Bộ giải đối chứng',detail:'Phương pháp chuẩn, tính toán chính xác'},
     {title:'Phương pháp nghiên cứu',detail:'Công thức nhanh cần kiểm tra'}],
    [{title:'So sánh kết quả và tìm phản ví dụ',detail:'Kiểm tra điều kiện, sai số, trường hợp biên'}],
    [{title:'Vượt thực nghiệm',detail:'Chờ kiểm định Bước 4',target:'reviews',tone:'good',marker:'✓'},
     {title:'Phát hiện sai sót',detail:'Trả về Bước 2 nghiên cứu lại',target:'feedback',tone:'bad',marker:'×'}],
  ]);
}

function workflow(title,rows) {
  return '<section class="research-flow" aria-label="'+esc(title)+'"><h3>'+esc(title)+'</h3><ol>'+
    rows.map(row=>'<li class="research-flow-row'+(row.length>1?' is-split':'')+'">'+row.map(node=>{
      const body='<strong>'+(node.marker?'<span aria-hidden="true">'+node.marker+' </span>':'')+esc(node.title)+'</strong>'+
        (node.detail?'<small>'+esc(node.detail)+'</small>':'');
      const css='research-flow-node'+(node.tone?' is-'+node.tone:'');
      return node.target?'<button type="button" class="'+css+'" data-flow="'+esc(node.target)+'">'+body+'</button>':
        '<div class="'+css+'">'+body+'</div>';
    }).join('')+'</li>').join('')+'</ol></section>';
}

export function researchProgress(processed,maximum) {
  return '<div class="research-progress"><div><strong>Tiến độ thực nghiệm</strong><span>'+
    formatPercent(maximum ? processed/maximum : null)+'</span></div>'+
    '<progress aria-label="Tiến độ thực nghiệm" value="'+(maximum?processed:0)+'" max="'+(maximum||1)+'"></progress></div>';
}

export function labResult(info, job, hasReportLink=false) {
  return researchMetrics([
    ['Đã thực nghiệm',formatNumber(info?.counts.evaluated)],
    ['Kết quả đúng',formatNumber(info?.counts.matches)],
    ['Phản ví dụ',formatNumber(info?.counts.mismatches)],
    ['Tỷ lệ vượt thử nghiệm',formatPercent(info?.passRate)],
  ],'data-lab-metrics')+researchProgress(info?.counts.unique,job?.sampleCount)+
    (info?'<div class="research-sample-analysis"><h3>Kết quả phân tích mẫu</h3>'+
      sampleRows(info)+labOutcome(info)+
      '<p class="research-muted">Báo cáo cục bộ · Chưa xác thực'+
      (hasReportLink?' · '+esc(job.title)+' · v'+esc(job.methodVersion):'')+'</p></div>':
      '<p class="research-muted" role="status">Chưa có báo cáo thực nghiệm.</p>');
}

function sampleRows(info) {
  function check(group) {
    if(!group)return ['neutral','Chưa có số liệu'];
    if(group.mismatches)return ['bad',formatNumber(group.mismatches)+' lỗi'];
    return group.matches ? ['good','Đạt'] : ['neutral','Chưa có ca đánh giá'];
  }
  const undefinedCount=info.analysis?.undefined ?? info.counterexamples.filter(row=>row.reason==='candidate-undefined').length;
  const domain=undefinedCount
    ? ['bad',(!info.analysis&&info.counterexamples.length<info.counts.mismatches?'Ít nhất ':'')+formatNumber(undefinedCount)+' lỗi']
    : info.referenceErrors['condition-undefined']
      ? ['neutral','Chưa kết luận']
      : info.analysis&&info.counts.evaluated ? ['good','Đạt'] : ['neutral','Chưa có số liệu'];
  const rows=[
    ['Kiểm tra hệ số nguyên',check(info.analysis?.integers)],
    ['Kiểm tra phân số',check(info.analysis?.fractions)],
    ['Kiểm tra miền xác định',domain],
  ];
  return '<ul class="research-sample-rows">'+rows.map(([label,[tone,text]])=>
    '<li><span><i class="is-'+tone+'" aria-hidden="true">'+({good:'✓',bad:'!',neutral:'–'}[tone])+
    '</i>'+esc(label)+'</span><strong class="is-'+tone+'">'+esc(text)+'</strong></li>').join('')+'</ul>';
}

function labOutcome(info) {
  const variants={
    PASSED:['good','Vượt tiêu chuẩn thực nghiệm','Có thể chuyển sang hàng đợi kiểm định Bước 4.'],
    FAILED:['bad','Chưa đạt tiêu chuẩn kiểm chứng','Chuyển về Bước 2 để xem lại công thức hoặc điều kiện áp dụng.'],
    INCONCLUSIVE:['neutral','Chưa thể kết luận','Xem độ bao phủ mẫu và kết quả đối chứng.'],
    UNSUPPORTED:['neutral','Bộ giải chưa hỗ trợ','Cần chọn bộ giải phù hợp hoặc kiểm định thủ công.'],
    CANCELLED:['neutral','Đã hủy thực nghiệm','Các kết quả lưu được thuộc phần đã chạy.'],
    ERROR:['bad','Thực nghiệm gặp lỗi','Xem giới hạn và nhật ký trong báo cáo.'],
  };
  const [tone,title,detail]=variants[info.outcome];
  return '<aside class="research-outcome is-'+tone+'"><strong>'+esc(title)+'</strong><p>'+esc(detail)+'</p></aside>';
}
