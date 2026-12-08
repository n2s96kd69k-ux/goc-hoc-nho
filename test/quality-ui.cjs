const {chromium,firefox,webkit}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const inkFixture = '/test-api/vact/recognize';
let inkRequests = 0;
const server=http.createServer(async (req,res)=>{
 const pathname=req.url.split('?')[0];
 if (pathname === inkFixture) {
  assert.equal(req.headers.authorization,'Bearer student-test-token');
  const mode = new URL(req.url,'http://localhost').searchParams.get('mode') || 'convert';
  const type = mode !== 'convert' || inkRequests === 0 ? 'image' : 'strokes';
  if (req.method === 'GET') {
   return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ok:true,result:{input:type,mode}}));
  }
  assert.equal(req.method,'POST');
  assert.equal(req.headers['content-type'],type === 'image' ? 'image/png' : 'application/json');
  const chunks=[];
  for await (const chunk of req) chunks.push(chunk);
  const body=Buffer.concat(chunks);
  if (type === 'image') {
   assert.equal(body.subarray(1,4).toString(),'PNG');
   assert.ok(body.readUInt32BE(16) < 1500);
  } else {
   const {strokes} = JSON.parse(body);
   assert.equal(strokes.length,1);
   assert.ok(strokes[0].length > 2);
   assert.ok(strokes[0][0][0] < strokes[0].at(-1)[0]);
  }
  const exercise={items:[{problem:'3 × 2 = 6',answer:'6',verdict:'unclear',
   steps:['**Đáp án**: \\(3 \\times 2 = 6\\)']}]};
  if (mode === 'solve') exercise.items.push(
   {problem:'Tìm quy luật của dãy',answer:'8',verdict:'missing',steps:['Mỗi số gấp đôi số trước.'],
    classification:{subject:'logic',form:'Tìm quy luật',topics:['Dãy số'],outsideVact:false}},
   {problem:'Vòng lặp chạy mấy lần?',answer:'2',verdict:'missing',steps:['Đếm hai lần lặp.'],
    classification:{subject:'other',form:'Đọc hiểu mã nguồn',topics:['Lập trình'],outsideVact:true}},
  );
  return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
   ok:true,result: mode === 'convert' ? {mode,text:++inkRequests === 1 ? '' : 'Chữ nhận dạng'} : {mode,exercise},
  }));
 }
 const p=path.resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
 if(!p.startsWith(root+'/'))return res.writeHead(403).end();
 fs.readFile(p,(e,d)=>{
  if(e)return res.writeHead(404).end();
  res.setHeader('Content-Type',/\.m?js$/.test(p)?'application/javascript':p.endsWith('.css')?'text/css':p.endsWith('.wasm')?'application/wasm':'text/html');
  res.end(d);
 });
});
const fixtureCloud=role=>`
 let access={uid:'admin',role:'${role}',status:'active',ready:true,owner:true,adminCredits:0};const listeners=new Set();const authListeners=new Set();
 let user={uid:'admin',email:'admin@example.test',displayName:'Admin',getIdToken:async()=> 'student-test-token'};
 export const OWNER_UID='admin';export const OWNER_ID='GHN-776J9W';export const firebaseDb=()=>({});export const getCurrentUser=()=>user;
 export const accountId=()=> 'GHN-ADMIN1';export const isCurrentAdmin=()=>access.role==='admin';export const getAccountAccess=()=>access;
 export const requireAdmin=async()=>isCurrentAdmin()?user:null;
 export function onAccountAccessChange(fn){listeners.add(fn);setTimeout(()=>fn(access),0);return ()=>listeners.delete(fn);}
 window.__useServerWallet=()=>{access={...access,economyVersion:1};listeners.forEach(fn=>fn(access));};
 window.__switchWalletUser=()=>{user={...user,uid:'other'};access={...access,uid:'other'};listeners.forEach(fn=>fn(access));};

 window.__changeAccount=(uid,status='active')=>{
   user=uid?{uid,email:uid+'@example.test',getIdToken:async()=> 'student-test-token'}:null;
   access={...access,uid, status, economyVersion:0};listeners.forEach(fn=>fn(access));authListeners.forEach(fn=>fn(user));
 };
 export function onCloudAuthChange(fn){authListeners.add(fn);setTimeout(()=>fn(user),0);return ()=>authListeners.delete(fn);}
 export const loadCloudState=async()=>{if(window.__failLoad)throw Error('offline');return null;};export const saveCloudState=async()=>{if(window.__failCloud)throw Error('offline');return true;};
 export const loginWithGoogle=async()=>user;export const loginWithEmail=async()=>user;export const registerWithEmail=async()=>user;export const logoutCloud=async()=>{};export const friendlyAuthError=e=>e.message;
`;

(async()=>{
 const browserName = process.env.QUALITY_BROWSER || 'chromium';
 const engine = {chromium,firefox,webkit}[browserName];
 assert.ok(engine, `Unsupported browser: ${browserName}`);
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try {
  browser = await engine.launch(browserName === 'chromium'
    ? {executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox']}
    : {headless:true});
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  page.on('console',entry=>{
    if (entry.type()==='warning' && entry.text().includes('Không mở được tài liệu V-ACT')) console.warn(entry.text());
  });
  await page.route('**/js/cloud.js',r=>r.fulfill({contentType:'application/javascript',body:fixtureCloud('member')}));
  for(const [file,body] of Object.entries({'studyPresence.js':'export const startStudyPresence=fn=>{fn(0);return ()=>{};};','notifications/data.js':'export const startNotifications=()=>{};'})){
   await page.route('**/js/'+file,r=>r.fulfill({contentType:'application/javascript',body}));
  }
  await page.route('https://www.gstatic.com/firebasejs/**',r=>r.fulfill({contentType:'application/javascript',body:`
    export const collection=(db,...parts)=>parts.join('/'),doc=collection;
    export const getDoc=async()=>({exists:()=>false}),getDocFromServer=getDoc,deleteDoc=async()=>{},query=x=>x,
      where=()=>({}),orderBy=()=>({}),limit=()=>({}),documentId=()=>({}),startAfter=()=>({}),runTransaction=async()=>{},
      serverTimestamp=()=>({}),getDocs=async()=>({docs:[]}),setDoc=async()=>{};
    export function onSnapshot(ref,fn){
      const rows=window.__walletRows;
      const subscriptions = window.__walletListeners ||= new Map();
      if (!subscriptions.has(ref)) subscriptions.set(ref, new Set());
      const listeners = subscriptions.get(ref);
      listeners.add(fn);
      if(rows&&Object.hasOwn(rows,ref))queueMicrotask(()=>fn(rows[ref]()));
      return ()=>listeners.delete(fn);
    }
  `}));
  const url='http://127.0.0.1:'+server.address().port;
  await page.route('https://fonts.**/**',r=>r.abort());
  await page.addInitScript(({worker,fixture}) => {
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, options) => nativeFetch(typeof input === 'string' && (input === worker || input.startsWith(worker + '?')) ? fixture + input.slice(worker.length) : input, options);
  }, {worker:'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/vact/recognize',fixture:inkFixture});
  const deferredPages = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (/^\/js\/pages\/(admin|room|goals|stats|practice)\.js$/.test(path) || path === '/js/vact/methods.js') deferredPages.push(path);
  });
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:15000});await page.waitForSelector('#settings-btn');
  assert.deepEqual(deferredPages, []);
  let releaseStats;
  const delayedStats = new Promise(resolve => { releaseStats = resolve; });
  await page.route(url => url.pathname === '/js/pages/stats.js', async route => {
    await delayedStats;
    return route.continue();
  });
  await page.evaluate(() => { location.hash = '/stats'; });
  await page.locator('#main[aria-busy=true]').waitFor();
  await page.evaluate(() => { location.hash = '/'; });
  await page.locator('#today-bar').waitFor();
  const statsResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/js/pages/stats.js');
  releaseStats();
  await statsResponse;
  await page.waitForFunction(() => document.querySelector('#today-bar') && !document.querySelector('#main').hasAttribute('aria-busy'));
  assert.deepEqual(deferredPages, ['/js/pages/stats.js']);
  console.log('PASS: cold overview skips unused pages and a delayed import does not replace the current route');
  await page.evaluate(async () => {
    const {receiveNotifications} = await import('/js/notifications/store.js');
    receiveNotifications([{id:'global:keyboard-a', type:'global_banner', content:'Thông báo thử',createdAt:1}]);
  });
  const notificationBell = page.locator('#notification-bell');
  await notificationBell.focus();
  await page.keyboard.press('Enter');
  assert.equal(await notificationBell.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'close-notifications');
  await page.evaluate(async () => {
    const {receiveNotifications} = await import('/js/notifications/store.js');
    receiveNotifications([{id:'global:keyboard-a',type:'global_banner',content:'<b>Đã sửa</b>',createdAt:1}]);
  });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'close-notifications');
  await page.locator('.notification-banner-content').filter({hasText:'<b>Đã sửa</b>'}).waitFor();
  assert.equal(await page.locator('#notification-items b').count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await notificationBell.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'notification-bell');
  await page.locator('.notification-banner-close').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  assert.equal(await page.locator('#notification-banner').evaluate(el => el.inert), true);
  await notificationBell.click();
  await page.evaluate(() => { location.hash = '/week'; });
  await page.locator('#notification-panel').waitFor({state:'hidden'});
  await page.evaluate(() => { location.hash = '/'; });
  await page.locator('#today-bar').waitFor();
  assert.equal(await notificationBell.getAttribute('aria-expanded'), 'false');
  console.log('PASS: notification keyboard focus, live edits, escaped content and route dismissal');


  await page.evaluate(async()=>{const {getState}=await import('/js/state.js');const {parseImportFile}=await import('/js/storage.js');parseImportFile(JSON.stringify({app:'goc-hoc-nho',data:getState()}));});
  await page.evaluate(async()=>{const {openModal}=await import('/js/components/modal.js');document.querySelector('#settings-btn').focus();window.testModal=openModal({title:'Kiểm tra',content:'<input aria-label="Test"><button id="last">Cuối</button>'});});
  await page.waitForFunction(()=>document.activeElement?.classList.contains('modal-close'));
  assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('modal-close')),true);
  await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'last');
  await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.classList.contains('modal-close')),true);
  await page.keyboard.press('Escape');await page.waitForTimeout(250);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'settings-btn');
  await page.evaluate(async () => {
    const {openModal} = await import('/js/components/modal.js');
    const routed = new Promise(resolve => window.addEventListener('hashchange',resolve,{once:true}));
    location.hash = '/week';
    await routed;
    openModal({title:'Hộp thoại trong lúc đổi trang',content:'<button type="button">Tiếp tục</button>'});
  });
  await page.waitForFunction(() => !document.querySelector('#main').classList.contains('page-leave'));
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('modal-close')), true);
  await page.keyboard.press('Escape');
  await page.locator('#modal-root .modal-backdrop').waitFor({state:'detached'});
  await page.evaluate(() => { location.hash = '/'; });
  await page.locator('#today-bar').waitFor();

  await page.evaluate(()=>{const original=Storage.prototype.setItem;window.restoreStorage=()=>Storage.prototype.setItem=original;Storage.prototype.setItem=function(k,v){if(k==='goc-hoc-nho:v1'||k.startsWith('goc-hoc-nho:v1:'))throw new DOMException('full','QuotaExceededError');return original.call(this,k,v);};});
  await page.evaluate(async()=>{const {update}=await import('/js/state.js');update(s=>{s.settings.userName='Test';},{silent:true});});
  await page.waitForSelector('.save-feedback:not([hidden])');assert.match(await page.locator('.save-feedback').innerText(),/Chưa lưu/);
  await page.evaluate(()=>window.restoreStorage());await page.getByRole('button',{name:'Thử lưu lại'}).click();await page.waitForTimeout(1500);
  assert.equal(await page.locator('.save-feedback').isVisible(),false);
  await page.evaluate(async()=>{window.__failCloud=true;const {update}=await import('/js/state.js');update(s=>{s.settings.userName='Cloud retry';},{silent:true});});
  await page.waitForTimeout(1600);assert.match(await page.locator('.save-feedback').innerText(),/chưa đồng bộ/);
  await page.evaluate(()=>window.__failCloud=false);await page.getByRole('button',{name:'Thử lưu lại'}).click();await page.waitForTimeout(1600);
  assert.equal(await page.locator('.save-feedback').isVisible(),false);
  console.log('PASS: modal focus, keyboard loop, Escape, focus return, storage quota/cloud failure feedback and retries');
  await page.setViewportSize({width:320,height:720});
  const menu = page.locator('#menu-btn');
  await page.waitForFunction(() => document.querySelector('#sidebar').inert);
  await menu.focus();
  await page.keyboard.press('Enter');
  await page.locator('#close-sidebar').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'close-sidebar');
  assert.equal(await menu.getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(() => document.activeElement.hash), '#/settings');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'close-sidebar');
  await page.keyboard.press('Escape');
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'menu-btn');
  await page.locator('#skip-link').focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  await menu.click();
  await page.locator('.side-nav a[href="#/goals"]').click();
  await page.locator('#goal-form').waitFor();
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main');
  const goalsLayout = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll('#app-header *, #goal-form *')].filter(node => {
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.right > innerWidth + 1;
    }).slice(0,8).map(node => node.id || node.className?.baseVal || node.className || node.tagName),
  }));
  assert.equal(goalsLayout.width, 320, JSON.stringify(goalsLayout));
  await page.locator('#bottom-nav a[href="#/week"]').click();
  await page.locator('#planner').waitFor();
  const filter = page.locator('[data-filter="done"]');
  await filter.focus();
  await page.keyboard.press('Enter');
  assert.equal(await filter.getAttribute('aria-pressed'), 'true');
  assert.equal(await filter.evaluate(element => document.activeElement === element), true);
  const contrast = (locator, background) => locator.evaluate((element, backgroundSelector) => {
    const {color} = getComputedStyle(element);
    const {backgroundColor} = getComputedStyle(backgroundSelector ? element.closest(backgroundSelector) : element);
    const luminance = rgb => rgb.match(/\d+/g).slice(0,3).map(Number).map(value => value / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
      .reduce((sum,value,index) => sum + value * [0.2126,0.7152,0.0722][index], 0);
    const values = [luminance(color),luminance(backgroundColor)].sort((a,b) => b - a);
    return (values[0] + 0.05) / (values[1] + 0.05);
  }, background);
  assert.ok(await contrast(page.locator('#add-task-btn')) >= 4.5);

  await page.locator('[data-filter="all"]').click();
  await page.locator('#bottom-nav a[href="#/room"]').click();
  const sheet = page.locator('#side-fab');
  await sheet.focus();
  await page.keyboard.press('Enter');
  assert.equal(await sheet.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement.closest('#room-side') !== null), true);
  await page.locator('[data-panel="shop"]').click();
  const ownedTag = page.locator('.shop-item .owned-tag').first();
  await ownedTag.waitFor();
  assert.ok(await contrast(ownedTag,'.shop-item') >= 4.5);

  await page.keyboard.press('Escape');
  assert.equal(await sheet.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'side-fab');
  await page.locator('#bottom-nav a[href="#/pomodoro"]').click();
  await page.getByRole('combobox',{name:'Nhiệm vụ tập trung'}).waitFor();
  await page.setViewportSize({width:1280,height:720});
  await page.evaluate(() => { location.hash = '/'; });
  console.log('PASS: keyboard drawer, Skip to main, responsive goals at 320px, sheet and filter focus, primary button contrast');

  await page.locator('#planner').waitFor();
  const nextWeek = page.locator('[data-week="1"]');
  const currentWeek = page.locator('[data-week="0"]');
  const initialWeekLabel = await currentWeek.textContent();
  await nextWeek.focus();
  await page.keyboard.press('Enter');
  assert.notEqual(await currentWeek.textContent(), initialWeekLabel);
  assert.equal(await nextWeek.evaluate(button => document.activeElement === button), true);
  await currentWeek.click();
  const calendarCells = page.locator('#side-calendar .cal-cell[data-date]');
  const calendarDate = await calendarCells.first().getAttribute('data-date');
  await page.evaluate(async date => {
    const {addTask} = await import('/js/tasks.js');
    addTask({date, title:'Nhiệm vụ thử bàn phím'});
  }, calendarDate);
  const calendarDay = page.locator(`#side-calendar .cal-cell[data-date="${calendarDate}"]`);
  await calendarDay.focus();
  await page.keyboard.press('Enter');
  const detail = page.getByRole('dialog').filter({has:page.locator('.day-detail')});
  await detail.getByRole('button', {name:'Đóng',exact:true}).waitFor();
  await page.waitForFunction(() => document.activeElement?.classList.contains('modal-close'));
  const complete = detail.getByRole('button', {name:'Hoàn thành nhiệm vụ: Nhiệm vụ thử bàn phím'});
  const taskEdit = detail.getByRole('button', {name:'Nhiệm vụ thử bàn phím',exact:true});
  await complete.focus();
  await page.keyboard.press('Space');
  await detail.getByRole('button', {name:'Hoàn thành nhiệm vụ: Nhiệm vụ thử bàn phím',pressed:true}).waitFor();
  assert.equal(await complete.evaluate(button => document.activeElement === button), true);
  assert.equal(await taskEdit.evaluate(button => getComputedStyle(button.closest('.task')).opacity), '1');
  assert.ok(await contrast(taskEdit, '.modal') >= 4.5);
  const mood = detail.locator('[data-mood]').first();
  const moodBefore = await mood.getAttribute('aria-pressed');
  await mood.focus();
  await page.keyboard.press('Enter');
  assert.notEqual(await mood.getAttribute('aria-pressed'), moodBefore);
  assert.equal(await mood.evaluate(button => document.activeElement === button), true);
  const selectedMood = detail.locator('[data-mood][aria-pressed="true"]');
  if (moodBefore === 'true') await page.keyboard.press('Enter');
  await selectedMood.evaluate(async button => {
    getComputedStyle(button).backgroundColor;
    await Promise.all(button.getAnimations().map(animation => animation.finished));
  });
  assert.ok(await contrast(selectedMood.locator('small'), '.mood-btn') >= 4.5);
  await detail.getByRole('textbox', {name:'Ghi chú',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await detail.waitFor({state:'detached'});
  assert.equal(await calendarDay.evaluate(button => document.activeElement === button), true);

  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.closest('.modal-backdrop')?.querySelector('.day-detail'));
  await taskEdit.focus();
  await page.keyboard.press('Enter');
  const taskForm = page.getByRole('dialog', {name:/Sửa nhiệm vụ/});
  const title = taskForm.getByRole('textbox', {name:'Tên nhiệm vụ'});
  await title.waitFor();
  assert.equal(await title.inputValue(), 'Nhiệm vụ thử bàn phím');
  await detail.waitFor({state:'detached'});
  await page.waitForFunction(() => document.activeElement === document.querySelector('#task-form [name="title"]'));
  await page.keyboard.press('Escape');
  await taskForm.waitFor({state:'detached'});
  assert.equal(await calendarDay.evaluate(button => document.activeElement === button), true);

  await page.setViewportSize({width:390,height:720});
  await menu.click();
  await calendarDay.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.closest('.modal-backdrop')?.querySelector('.day-detail'));
  await page.keyboard.press('Escape');
  await detail.waitFor({state:'detached'});
  assert.equal(await menu.evaluate(button => document.activeElement === button), true);
  await page.setViewportSize({width:1280,height:720});
  console.log('PASS: week navigation and day details retain keyboard focus; editable tasks, completion, mood and notes are labelled');

  const practiceLink = page.locator('#sidebar a[href="#/practice"]');
  assert.equal(await practiceLink.evaluate(link => link.previousElementSibling?.hash), '#/subjects');
  await practiceLink.click();
  const practiceHeading = page.getByRole('heading', {name:'Bảng nháp',level:1,exact:true});
  await practiceHeading.waitFor();
  assert.equal(await page.getByText('Ngân hàng mẹo và phương pháp giải nhanh',{exact:true}).count(),0);
  assert.equal(await practiceLink.getAttribute('aria-current'), 'page');
  assert.ok(deferredPages.includes('/js/pages/practice.js'));
  assert.ok(deferredPages.includes('/js/vact/methods.js'));

  const catalog = page.getByRole('region', {name:'Danh mục V-ACT'});
  const catalogToggle = page.getByRole('button', {name:'Danh mục V-ACT',exact:true});
  const search = catalog.getByLabel('Tìm trong danh mục', {exact:true});
  const section = catalog.getByRole('combobox', {name:'Phần thi',exact:true});
  const type = catalog.getByRole('combobox', {name:'Dạng câu',exact:true});
  const items = catalog.locator('#vact-results button:visible');
  const reader = page.locator('#vact-detail');
  const bench = page.locator('#vact-workbench');
  const detailTitle = reader.locator('h2');
  const tip = items.filter({hasText:'Lấy 100 làm mốc'});
  await page.locator('#vact-catalog').waitFor({state:'hidden'});
  assert.equal(await catalogToggle.evaluate(button=>!!button.closest('.vact-board-toolbar')),true);
  const noteShortcut=bench.getByRole('button',{name:'Ghi chú',exact:true});
  assert.equal(await noteShortcut.evaluate(button=>getComputedStyle(button).backgroundColor),await bench.locator('.vact-board-toolbar').evaluate(toolbar=>getComputedStyle(toolbar).backgroundColor));
  assert.equal(await page.locator('#main').evaluate(element=>getComputedStyle(element).paddingTop),'6px');
  const benchWidth = await bench.evaluate(element => element.offsetWidth);

  await catalogToggle.press('Enter');
  assert.equal(await catalogToggle.isVisible(),false);
  await catalog.locator('h2').waitFor();
  const panelTop = await catalog.evaluate(element => element.offsetTop);
  const panelBox = await catalog.boundingBox();
  assert.ok(await items.first().evaluate(button=>button.offsetWidth >= button.parentElement.clientWidth-1));
  assert.ok(panelBox.x > (await bench.boundingBox()).x);
  assert.equal(await catalog.evaluate(panel=>panel.offsetLeft+panel.offsetWidth-panel.parentElement.offsetWidth),0);
  assert.equal(panelTop,0);
  assert.equal(await bench.evaluate(element => element.offsetWidth),benchWidth);
  assert.equal(await search.evaluate(input => document.activeElement === input),true);
  await page.keyboard.press('Escape');
  assert.equal(await catalogToggle.getAttribute('aria-expanded'),'false');
  assert.equal(await catalogToggle.evaluate(button => document.activeElement === button),true);
  await catalogToggle.click();
  await bench.getByRole('heading',{name:'Bảng nháp',exact:true}).click();
  await page.locator('#vact-catalog').waitFor({state:'hidden'});

  const surfaceCanvas = bench.locator('.vact-board-canvas');
  const savedBoard = () => page.evaluate(() => JSON.parse(localStorage.getItem('goc-hoc-nho.vact-board.v1')));
  const drawButton = name => bench.getByRole('button',{name,exact:true});
  const boardBox = await surfaceCanvas.boundingBox();
  await page.mouse.move(boardBox.x+45,boardBox.y+44);
  await page.mouse.down();
  await page.mouse.move(boardBox.x+200,boardBox.y+80,{steps:8});
  await page.mouse.up();
  assert.equal((await savedBoard()).objects[0].kind,'pen');
  await drawButton('Hoàn tác').click();
  assert.equal((await savedBoard()).objects.length,0);
  await drawButton('Làm lại').click();
  assert.equal((await savedBoard()).objects.length,1);
  await drawButton('Khoanh chữ viết tay').click();
  const selectionBox=await surfaceCanvas.boundingBox();
  await page.mouse.move(selectionBox.x+30,selectionBox.y+30);
  await page.mouse.down();
  await page.mouse.move(selectionBox.x+220,selectionBox.y+100,{steps:6});
  await page.mouse.up();
  await surfaceCanvas.click({button:'right',position:{x:80,y:60}});
  const exercisePanel = bench.getByRole('region',{name:'Kết quả AI'});
  const initialInk = (await savedBoard()).objects;
  await drawButton('Giải bài').click();
  await exercisePanel.locator('.vact-solution-answer strong').filter({hasText:/^6$/}).waitFor();
  await exercisePanel.locator('li').filter({hasText:'3 × 2 = 3 + 3 = 6'}).waitFor();
  assert.equal(await exercisePanel.locator('.vact-solution-steps li').first().evaluate(step=>getComputedStyle(step).animationName),'vact-solution-enter');
  await exercisePanel.getByText('Toán học · Tính giá trị biểu thức',{exact:true}).waitFor();
  await exercisePanel.getByText('Logic · Tìm quy luật',{exact:true}).waitFor();
  await exercisePanel.getByText('Dãy số',{exact:true}).waitFor();
  await exercisePanel.getByText('Ngoài phạm vi V-ACT',{exact:true}).waitFor();
  await exercisePanel.getByText('Lập trình',{exact:true}).waitFor();
  assert.deepEqual((await savedBoard()).objects,initialInk);
  await exercisePanel.getByRole('button',{name:'Đóng',exact:true}).click();
  await surfaceCanvas.click({button:'right',position:{x:80,y:60}});
  await drawButton('Kiểm tra').click();
  await exercisePanel.locator('[data-verdict="correct"]').filter({hasText:'Đúng'}).waitFor();
  await exercisePanel.locator('.vact-solution-answer strong').filter({hasText:/^6$/}).waitFor();
  assert.deepEqual((await savedBoard()).objects,initialInk);
  await exercisePanel.getByRole('button',{name:'Đóng',exact:true}).click();
  await surfaceCanvas.click({button:'right',position:{x:80,y:60}});
  await drawButton('Chuyển thành chữ').click();
  await bench.locator('[data-board-status]').filter({hasText:'AI chưa nhận ra nội dung vùng này'}).waitFor();
  assert.equal((await savedBoard()).objects[0].kind,'pen');
  await surfaceCanvas.click({button:'right',position:{x:80,y:60}});
  await drawButton('Chuyển thành chữ').click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('goc-hoc-nho.vact-board.v1')).objects[0].text==='Chữ nhận dạng');
  assert.equal(inkRequests,2);
  assert.equal(await bench.getByLabel('Chữ nhận dạng').count(),0);
  await drawButton('Hoàn tác').click();
  assert.equal((await savedBoard()).objects[0].kind,'pen');
  await drawButton('Cài đặt bảng').click();
  const boardSettings = bench.getByRole('region',{name:'Cài đặt bảng trắng'});
  await boardSettings.getByRole('button',{name:'Ô vuông',exact:true}).click();
  assert.equal((await savedBoard()).background,'grid');
  await boardSettings.getByRole('button',{name:'Kanban',exact:true}).click();
  assert.ok((await savedBoard()).objects.some(item=>item.text==='Cần làm'));
  await drawButton('Cài đặt bảng').click();
  await drawButton('Thước đo').click();
  await bench.getByLabel('Độ dài (cm)',{exact:true}).fill('3,54');
  const rulerBox = await surfaceCanvas.boundingBox();
  await page.mouse.move(rulerBox.x+80,rulerBox.y+90);
  await page.mouse.down();
  await page.mouse.move(rulerBox.x+107,rulerBox.y+115,{steps:4});
  await page.mouse.up();
  const measured = (await savedBoard()).objects.at(-1);
  const [[rulerX,rulerY],[endX,endY]] = measured.points;
  assert.equal(measured.kind,'ruler');
  assert.ok(Math.abs(Math.hypot(endX-rulerX,endY-rulerY)*2.54/96-3.54)<1e-9);
  assert.ok(endX>rulerX && endY>rulerY);
  await surfaceCanvas.press('Control+z');
  const boardText = bench.getByLabel('Chữ trên bảng');
  await drawButton('Thêm chữ').click();
  await boardText.fill('Nhớ kiểm tra miền xác định');
  await boardText.press('Shift+Enter');
  assert.ok((await boardText.inputValue()).endsWith('\n'));
  await boardText.press('2');
  await boardText.press('Enter');
  assert.equal(await boardText.isVisible(),false);
  assert.equal(await drawButton('Thêm chữ').getAttribute('aria-pressed'),'false');
  const added = (await savedBoard()).objects.at(-1);
  assert.equal(added.text,'Nhớ kiểm tra miền xác định\n2');
  const textBox = await surfaceCanvas.boundingBox();
  await page.mouse.move(textBox.x+65,textBox.y+77);
  await page.mouse.down();
  await page.mouse.move(textBox.x+135,textBox.y+112,{steps:5});
  await page.mouse.up();
  assert.ok((await savedBoard()).objects.at(-1).points[0][0] > added.points[0][0]);
  await surfaceCanvas.press('Control+z');
  await surfaceCanvas.press('Control+z');
  assert.ok(!(await savedBoard()).objects.some(item=>item.text===added.text));
  for (const name of ['Ghi âm nháp','Ghim lời nhắc','Chia sẻ bản sao']) {
    assert.equal(await drawButton(name).count(),0);
  }
  await drawButton('Thêm chữ').click();
  await boardText.waitFor();
  await drawButton('Máy tính').click();
  assert.equal(await bench.getByLabel('Chữ trên bảng').isVisible(),false);
  await catalogToggle.click();
  assert.equal(await bench.getByRole('textbox',{name:'Biểu thức'}).isVisible(),false);
  await catalog.getByRole('button',{name:'Đóng danh mục'}).click();
  await page.locator('#vact-catalog').waitFor({state:'hidden'});

  await drawButton('Ghi chú').click();
  const note = bench.getByLabel('Ghi chú tạm');
  await note.fill('Nháp: kiểm tra phần trăm');
  await bench.getByRole('button',{name:'Lưu',exact:true}).click();
  await bench.getByText('Đã lưu trên trình duyệt này.').waitFor();
  await bench.getByRole('button',{name:'Máy tính',exact:true}).click();
  const expression = bench.getByRole('textbox',{name:'Biểu thức'});
  const result = bench.getByLabel('Kết quả',{exact:true});
  const key = name => bench.getByRole('button',{name,exact:true});
  await key('1').click();
  await key('Nhập phân số').click();
  await key('3').click();
  await key('+').click();
  await key('1').click();
  await key('Nhập phân số').click();
  await key('6').click();
  await key('Tính kết quả').click();
  assert.equal(await result.textContent(),'1/2');
  await key('Đổi phân số và thập phân').click();
  assert.equal(await result.textContent(),'0.5');
  await key('Đổi phân số và thập phân').click();
  await key('SHIFT').click();
  await key('sin⁻¹').click();
  await key('0').click();
  await key('.').click();
  await key('5').click();
  await key(')').click();
  await expression.press('Enter');
  assert.equal(await result.textContent(),'30');

  await catalogToggle.click();
  const total = await items.count();
  for (const part of ['vi','en','math','science']) {
    await section.selectOption(part);
    const count = await items.count();
    assert.ok(count > 0 && count < total, `Tips in ${part}: ${count}/${total}`);
  }
  await section.selectOption('math');
  const mathTotal = await items.count();
  await type.selectOption('Tỉ lệ và phần trăm');
  assert.ok(await items.count() < mathTotal);
  await search.fill('Lấy 100 làm mốc');
  assert.equal(await items.count(), 1);
  await search.fill('lay 100 lam moc');
  assert.equal(await items.count(), 1);
  await tip.focus();
  await page.keyboard.press('Enter');
  assert.match(await page.locator('#vact-results [aria-current]').textContent(),/Lấy 100 làm mốc/);
  await page.locator('#vact-catalog').waitFor({state:'hidden'});
  assert.equal(await detailTitle.textContent(), 'Lấy 100 làm mốc');
  for (const label of ['Dấu hiệu nhận biết', 'Cách làm nhanh', 'Điều kiện áp dụng', 'Lỗi dễ gặp', 'Ví dụ']) {
    await reader.getByText(label, {exact:true}).waitFor();
  }
  await reader.getByRole('button',{name:/Đóng bài/}).click();
  await key('Máy tính').click();
  assert.equal(await result.textContent(),'30');
  await key('Ghi chú').click();
  assert.equal(await note.inputValue(),'Nháp: kiểm tra phần trăm');
  await catalogToggle.click();
  assert.equal(await search.inputValue(),'lay 100 lam moc');
  await section.selectOption('en');
  assert.equal(await items.count(), 0);
  assert.equal(await page.locator('#vact-status').textContent(), 'Không tìm thấy mục phù hợp.');
  assert.equal(await bench.isVisible(), true);

  await search.fill('');
  await section.selectOption('math');
  const methods = catalog.getByRole('radio', {name:'Phương pháp',exact:true});
  await methods.focus();
  await page.keyboard.press('Space');
  assert.equal(await methods.isChecked(), true);
  assert.equal(await tip.count(), 0);
  const viet = items.filter({hasText:'Dùng tổng và tích để bỏ qua bước giải nghiệm'});
  await viet.click();
  await page.locator('#vact-catalog').waitFor({state:'hidden'});
  assert.equal(await detailTitle.textContent(), 'Dùng tổng và tích để bỏ qua bước giải nghiệm');

  await page.setViewportSize({width:320,height:720});
  await page.evaluate(() => { location.hash = '/'; });
  await page.locator('#today-bar').waitFor();
  await menu.click();
  await practiceLink.click();
  await practiceHeading.waitFor();
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  await page.locator('#vact-catalog').waitFor({state:'hidden'});
  assert.equal((await savedBoard()).background,'grid');
  await drawButton('Ghi chú').click();
  assert.equal(await note.inputValue(),'Nháp: kiểm tra phần trăm');
  await bench.getByRole('button',{name:'Xóa',exact:true}).click();
  assert.equal(await note.inputValue(),'');
  await bench.getByRole('button',{name:'Máy tính',exact:true}).click();
  await expression.waitFor();
  const mode = bench.getByLabel('Chế độ tính');
  await mode.selectOption('equation');
  await key('Thử ví dụ').click();
  await key('Tính').click();
  assert.match(await bench.getByLabel('Kết quả chế độ').textContent(),/2[\s\S]*3|3[\s\S]*2/);
  await mode.selectOption('spreadsheet');
  await bench.getByLabel('Ô A1',{exact:true}).fill('2');
  await bench.getByLabel('Ô B1',{exact:true}).fill('=A1^3');
  await key('Tính bảng').click();
  assert.equal(await bench.locator('[data-cell="B1"] + span').textContent(),'8');
  await catalogToggle.click();
  const mobilePanel = await catalog.boundingBox();
  assert.ok(mobilePanel.x >= 0 && mobilePanel.x+mobilePanel.width <= 320);
  await catalog.getByRole('button',{name:'Đóng danh mục'}).click();
  assert.equal(await catalogToggle.getAttribute('aria-expanded'),'false');
  await catalogToggle.click();
  await section.selectOption('math');
  await search.fill('lay 100 lam moc');
  await tip.click();
  await reader.getByText('Ví dụ', {exact:true}).waitFor();
  assert.equal(await detailTitle.evaluate(heading => document.activeElement === heading), true);
  await reader.getByRole('button', {name:/Đóng bài/}).click();
  assert.equal(await bench.getByRole('heading',{name:'Bảng nháp',exact:true}).evaluate(heading => document.activeElement === heading), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.setViewportSize({width:1280,height:720});
  const sourcePdf = await page.evaluate(async ()=>{
    const {jsPDF}=await import('/js/vendor/vact-docs/pdf-export.mjs');
    const pdf=new jsPDF();
    pdf.text('Test page one',22,25);
    pdf.addPage();
    pdf.text('Test page two',22,25);
    return Array.from(new Uint8Array(pdf.output('arraybuffer')));
  });
  const docToggle=drawButton('Các trang');
  const docPanel=bench.getByRole('region',{name:'Các trang',exact:true});
  await bench.locator('[data-doc-file]').setInputFiles({name:'vact-test.pdf',mimeType:'application/pdf',buffer:Buffer.from(sourcePdf)});
  try { await page.locator('#vact-workbench[data-document-open]').waitFor({timeout:45000}); }
  catch (error) {throw new Error(`PDF import failed: ${await page.locator('[data-board-status]').textContent()}`,{cause:error});}
  for (const width of [1920,1280,390,320]) {
    await page.setViewportSize({width,height:720});
    assert.equal(await bench.locator('.vact-board-toolbar').evaluate(toolbar=>{
      const title=toolbar.querySelector('h1').getBoundingClientRect();
      const importer=toolbar.querySelector('[data-doc-import]');
      const upload=importer.getBoundingClientRect();
      const pages=toolbar.querySelector('[data-doc-pages]');
      const pageButton=pages.getBoundingClientRect();
      const drawing=toolbar.querySelector('.vact-board-controls').getBoundingClientRect();
      return importer.scrollWidth<=importer.clientWidth && pages.scrollWidth<=pages.clientWidth &&
        upload.right<pageButton.left && upload.top===pageButton.top &&
        upload.top<=title.bottom && title.top<=upload.bottom &&
        upload.bottom<=drawing.top && pageButton.right<=toolbar.getBoundingClientRect().right &&
        document.documentElement.scrollWidth<=innerWidth;
    }),true,`PDF actions fit above drawing controls at ${width}px`);
  }
  await docToggle.click();
  await docPanel.getByRole('button',{name:'Trang 1',exact:true}).waitFor();
  assert.equal(await docPanel.evaluate(panel=>{
    const box=panel.getBoundingClientRect();
    return box.left>=0 && box.right<=innerWidth;
  }),true);
  await docPanel.getByRole('button',{name:'Đóng danh sách trang',exact:true}).click();
  await page.setViewportSize({width:1280,height:720});
  const oldZoom=await bench.locator('[data-reset-view]').textContent();
  await drawButton('Vừa ngang').click();
  assert.ok(parseInt(await bench.locator('[data-reset-view]').textContent(),10)>parseInt(oldZoom,10));
  await docToggle.click();
  await docPanel.getByRole('button',{name:'Trang 1',exact:true}).waitFor();
  assert.equal(await docPanel.locator('[data-page]').count(),2);
  assert.equal(await docPanel.locator('img').first().evaluate(async img=>{await img.decode();return img.naturalWidth>100;}),true);
  await docPanel.getByRole('button',{name:'Trang 2',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-doc-pages]')?.textContent==='Trang 2/2');
  await drawButton('Thêm chữ').click();
  await boardText.fill('Ghi chú chỉ ở trang hai');
  await boardText.press('Enter');
  await page.locator('[data-board-status]').filter({hasText:'Đã lưu ghi chú'}).waitFor();
  const marks=await page.evaluate(async ()=>{
    const {loadWorkspaceState,loadAnnotations}=await import('/js/vact/document-storage.js?v=vact-document-tools');
    const {id}=await loadWorkspaceState();
    return {id,first:await loadAnnotations(id,0) || [],second:await loadAnnotations(id,1) || []};
  });
  assert.equal(marks.first.length,0);
  assert.equal(marks.second.at(-1).text,'Ghi chú chỉ ở trang hai');
  await docToggle.click();
  await docPanel.getByRole('button',{name:'Về bảng nháp',exact:true}).click();
  assert.equal(await bench.getAttribute('data-document-open'),null);
  assert.equal((await savedBoard()).background,'grid');
  await docToggle.click();
  await docPanel.getByRole('button',{name:'Mở tài liệu',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('[data-doc-pages]')?.textContent==='Trang 2/2');
  await docToggle.click();
  page.once('dialog',dialog=>dialog.dismiss());
  await docPanel.getByRole('button',{name:'Xóa tài liệu',exact:true}).click();
  assert.equal(await bench.getAttribute('data-document-open'),'');
  await docPanel.getByRole('button',{name:'Về bảng nháp',exact:true}).click();
  for (const extension of ['docx','pptx']) {
    const fixture=path.join(__dirname,'fixtures','vact',`hai-trang.${extension}`);
    await bench.locator('[data-doc-file]').setInputFiles(fixture);
    await page.locator('[data-board-status]').filter({hasText:'Đã mở và lưu tài liệu'}).waitFor({timeout:45000});
    await docToggle.click();
    assert.equal(await docPanel.locator('[data-page]').count(),2,extension);
    for (const thumbnail of await docPanel.locator('img').all()) {
      const hasInk=await thumbnail.evaluate(async img=>{
        await img.decode();
        const sample=document.createElement('canvas');
        sample.width=160;
        sample.height=160;
        const context=sample.getContext('2d');
        context.drawImage(img,0,0,sample.width,sample.height);
        return context.getImageData(0,0,160,160).data.some((channel,index)=>index%4!==3 && channel<155);
      });
      assert.equal(hasInk,true,`Blank preview in ${extension}`);
    }
    await docPanel.getByRole('button',{name:'Về bảng nháp',exact:true}).click();
  }
  await docToggle.click();
  const savedDocuments=docPanel.getByLabel('Tài liệu đã lưu');
  await savedDocuments.selectOption(marks.id);
  await docPanel.locator('[data-doc-name]').filter({hasText:'vact-test.pdf'}).waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await docPanel.getByRole('button',{name:'Xóa tài liệu',exact:true}).click();
  await docPanel.getByText('Đã xóa tài liệu và ghi chú đã lưu.',{exact:true}).waitFor();
  assert.equal(await bench.getAttribute('data-document-open'),null);
  assert.deepEqual(await page.evaluate(async id=>{
    const {loadDocument,loadLibrary,loadAnnotations}=await import('/js/vact/document-storage.js?v=vact-document-tools');
    return {document:await loadDocument(id) ?? null,marks:await loadAnnotations(id,1) ?? null,other:(await loadLibrary()).length};
  },marks.id),{document:null,marks:null,other:2});
  await docPanel.getByRole('button',{name:'Đóng danh sách trang',exact:true}).click();
  console.log('PASS: document toolbar spacing, fit width, reopen saved page and delete one document with confirmation');
  await page.evaluate(() => { location.hash = '/'; });
  await page.locator('#today-bar').waitFor();
  console.log('PASS: V-ACT catalog and reader, independent categories, search, keyboard selection and 320px layout');

  const surface = 'rgb(41, 37, 51)';
  const openRoute = async (path, selector) => {
    await page.evaluate(route => { location.hash = route; }, path);
    const target = page.locator(selector).first();
    await target.waitFor();
    return target;
  };
  await openRoute('/settings', '#theme-toggle');
  const darkToggle = page.getByRole('switch', {name:'Chế độ tối',exact:true});
  assert.equal(await darkToggle.isChecked(), false);
  await darkToggle.focus();
  await page.keyboard.press('Space');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.waitForFunction(color => getComputedStyle(document.querySelector('#settings-form')).backgroundColor === color, surface);
  assert.equal(await page.locator('html').evaluate(root => getComputedStyle(root).colorScheme), 'dark');
  const sectionColors = await page.locator('html').evaluate(root =>
    ['--matcha', '--peach', '--sky', '--butter', '--lavender'].map(name => getComputedStyle(root).getPropertyValue(name)));
  assert.equal(new Set(sectionColors).size, 5);

  await page.reload({waitUntil:'domcontentloaded'});
  await darkToggle.waitFor();
  assert.equal(await darkToggle.isChecked(), true);
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  for (const [path, selector] of [
    ['/', '.day-card'], ['/week', '.day-card'], ['/subjects', '.subject-card'],
    ['/pomodoro', '.pomo-card'], ['/goals', '#goal-form'], ['/stats', '.chart-grid .paper'],
    ['/room', '.room-panel'], ['/practice', '.vact-board-toolbar'],
  ]) {
    await openRoute(path, selector);
    await page.waitForFunction(({selector,color})=>{
      const target=document.querySelector(selector);
      return target && !target.closest('.page-leave') && getComputedStyle(target).backgroundColor===color;
    },{selector,color:surface});
  }

  await page.setViewportSize({width:320,height:740});
  await openRoute('/settings', '#theme-toggle');
  assert.equal(await darkToggle.isChecked(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await darkToggle.focus();
  await page.keyboard.press('Space');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light');
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#settings-form')).backgroundColor === 'rgb(255, 255, 255)');
  await page.setViewportSize({width:1280,height:720});
  await openRoute('/', '#today-bar');
  console.log('PASS: dark mode switch, persisted reload, page surfaces, palette and 320px layout');

  if (browserName !== 'chromium') {
    assert.deepEqual(errors, []);
    return;
  }

  const openServerShop = async hadPurchase => {
    await page.evaluate(hadPurchase => {
      const docs = items => ({docs:Object.entries(items).map(([id,row])=>({id,data:()=>row}))});
      window.__walletRows = {
        'users/admin/economy/wallet': () => ({data:()=>({version:1,balance:hadPurchase?40:100})}),
        'users/admin/ownedItems': () => docs(hadPurchase?{plant_small:{quantity:1}}:{}),
        'catalog': () => docs({plant_small:{price:60,maxQty:1,active:true}}),
      };
      window.__useServerWallet();
      location.hash = '/room';
    },hadPurchase);
    await page.locator('[data-panel="shop"]').click();
    await page.locator('[data-cat="plant"]').click();
  };
  const purchaseCalls = [];
  await page.route('https://dark-tooth-7030.n2s96kd69k.workers.dev/api/economy',async route=>{
    const request = route.request();
    assert.equal(request.headers().authorization,'Bearer student-test-token');
    purchaseCalls.push(request.postDataJSON());
    if(purchaseCalls.length <= 2) return route.abort();
    return route.fulfill({json:{ok:true,result:{balance:40,delta:-60,itemId:'plant_small',quantity:1}}});
  });
  await openServerShop(false);
  const plant = page.locator('[data-buy="plant_small"]');
  assert.match(await plant.innerText(),/60/);
  await plant.click();
  await plant.filter({hasText:'Kiểm tra lượt mua'}).waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForSelector('#settings-btn');
  await openServerShop(true);
  await plant.filter({hasText:'Kiểm tra lượt mua'}).click();
  await page.locator('.shop-item').filter({hasText:'Chậu cây nhỏ'}).getByText('Đã sở hữu').waitFor();
  assert.equal(purchaseCalls.length,3);
  assert.deepEqual(purchaseCalls[0],purchaseCalls[2]);
  assert.equal(purchaseCalls[2].itemId,'plant_small');
  assert.equal('price' in purchaseCalls[2],false);
  await page.locator('.header-coins').filter({hasText:'40 xu'}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: server catalog and balance, lost response, retry after reload with the same operation');
  const taskCalls = [];
  await page.unroute('https://dark-tooth-7030.n2s96kd69k.workers.dev/api/economy');
  await page.route('https://dark-tooth-7030.n2s96kd69k.workers.dev/api/economy', async route => {
    const command = route.request().postDataJSON();
    taskCalls.push(command);
    if (taskCalls.length <= 2) return route.abort();
    const task = command.type === 'task-create'
      ? { id:command.taskId, ...command.fields, done:false, version:0, coinGain:0 }
      : { id:command.taskId, ...taskCalls[2].fields, ...command.fields, done:true,
        version:command.type === 'task-move' ? 2 : 1, coinGain:5 };
    return route.fulfill({json:{ok:true,result:{task,delta:5}}});
  });
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForSelector('#settings-btn');
  const openTask = async () => {
    await page.evaluate(() => {
      window.__walletRows = {'users/admin/rewardTasks': () => ({docs:[]})};
      window.__useServerWallet();
      location.hash = '/';
    });
    await page.locator('#add-task-btn').click();
    await page.getByRole('textbox',{name:'Tên nhiệm vụ'}).fill('Ôn Toán trên máy chủ');
  };
  await openTask();
  await page.locator('#task-form button[type=submit]').click();
  await page.getByText('Không nhận được phản hồi từ máy chủ ví.', {exact:false}).waitFor();
  await page.reload({waitUntil:'domcontentloaded'});
  await page.waitForSelector('#settings-btn');
  await openTask();
  await page.locator('#task-form button[type=submit]').click();
  const taskRow = page.locator('.task').filter({hasText:'Ôn Toán trên máy chủ'});
  await taskRow.waitFor();
  assert.deepEqual(taskCalls[0], taskCalls[2]);
  await taskRow.locator('[data-toggle]').click();
  await page.locator('.task.done').filter({hasText:'Ôn Toán trên máy chủ'}).waitFor();
  assert.equal(taskCalls[3].type, 'task-complete');
  assert.equal(taskCalls[3].expectedVersion, 0);
  assert.deepEqual(errors, []);
  const source = taskRow.locator('.task-title');
  const day = await taskRow.evaluate(row => row.closest('.day-card').dataset.day);
  const target = page.locator(`.day-card:not([data-day="${day}"])`).first();
  const targetDay = await target.getAttribute('data-day');
  const from = await source.boundingBox();
  const to = await target.boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 48, {steps:10});
  await page.mouse.up();
  await target.locator('.task').filter({hasText:'Ôn Toán trên máy chủ'}).waitFor();
  assert.equal(taskCalls[4].type, 'task-move');
  assert.equal(taskCalls[4].expectedVersion, 1);
  assert.equal(taskCalls[4].fields.date, targetDay);
  console.log('PASS: task retry, completion and drag confirmed through the server route');
  const focusCalls = [];
  const balanceBeforeFocus = await page.evaluate(async () => (await import('/js/state.js')).getState().wallet.coins);
  await page.unroute('https://dark-tooth-7030.n2s96kd69k.workers.dev/api/economy');
  const actor = 'users/admin';
  const walletPath = actor + '/economy/wallet';
  async function pushRow(ref, row) {
    await page.evaluate(([ref, row]) => {
      window.__walletRows[ref] = () => ({data: () => row});
      window.__walletListeners.get(ref)?.forEach(fn => fn(window.__walletRows[ref]()));
    }, [ref, row]);
  }
  await page.route('https://dark-tooth-7030.n2s96kd69k.workers.dev/api/economy', async route => {
    const command = route.request().postDataJSON();
    focusCalls.push(command);
    if (focusCalls.length <= 2) return route.abort();
    const result = command.type === 'focus-complete'
      ? {status:'completed', reward:25, streak:{events:[]}}
      : {status:'running'};
    await route.fulfill({json:{ok:true,result}});
  });
  await pushRow(walletPath, {version:1,balance:100});
  await page.evaluate(() => { location.hash = '/pomodoro'; });
  await page.locator('#pomo-start').click();
  await page.locator('#pomo-feedback').filter({hasText:'Không nhận được phản hồi'}).waitFor();
  await page.locator('#pomo-start').click();
  await page.waitForFunction(() => document.querySelector('#pomo-feedback').hidden);
  assert.deepEqual(focusCalls[0], focusCalls[2]);
  const sessionId = focusCalls[0].sessionId;
  const sessionPath = actor + '/focusSessions/' + sessionId;
  const session = {status:'running', durationMs:1500000, elapsedMs:0, resumedAt:Date.now(),
    expiresAt:Date.now() + 86400000, revision:0};
  await pushRow(walletPath, {version:1,balance:100,activeSessionId:sessionId});
  await pushRow(sessionPath, session);
  await page.locator('#pomo-state').getByText('Đang tập trung…').waitFor();
  await page.locator('#pomo-pause').click();
  await page.waitForFunction(() => document.querySelector('#pomo-feedback').hidden);
  assert.equal(focusCalls[3].type, 'focus-pause');
  assert.equal(focusCalls[3].expectedRevision, 0);
  await pushRow(sessionPath, {...session,status:'paused',elapsedMs:600000,revision:1});
  await page.locator('#pomo-time').getByText('15:00').waitFor();
  await page.evaluate(async () => {
    const {todayKey} = await import('/js/utils.js');
    const path = 'users/admin/studyDays';
    const row = {focusMinutes: 45, pomodoros: 2, tasksDone: 3, subjects: {math: {minutes:45,pomodoros:2}}};
    window.__walletListeners.get(path).forEach(fn => fn({docs:[{id:todayKey(),data:()=>row}]}));
  });
  await page.locator('.pomo-today').filter({hasText:'45 phút'}).waitFor();
  await page.locator('.header-streak').filter({hasText:'1 ngày'}).waitFor();
  const totals = await page.evaluate(async () => (await import('/js/study-account.js')).subjectStudyTotals('math'));
  assert.deepEqual(totals, {minutes:45,pomodoros:2});

  await page.locator('#pomo-start').click();
  await page.waitForFunction(() => document.querySelector('#pomo-feedback').hidden);
  assert.equal(focusCalls[4].type, 'focus-resume');
  assert.equal(focusCalls[4].expectedRevision, 1);
  await pushRow(sessionPath, {...session,resumedAt:Date.now() - 1500001,revision:2});
  await page.locator('#pomo-state').getByText('Nghỉ ngơi').waitFor();
  assert.equal(focusCalls[5].type, 'focus-complete');
  const legacyBalance = await page.evaluate(async () => (await import('/js/state.js')).getState().wallet.coins);
  assert.equal(legacyBalance, balanceBeforeFocus);
  await page.getByRole('button',{name:'Tuyệt!',exact:true}).click();
  await pushRow(walletPath, {version:1,balance:125,totalEarned:145});
  await page.evaluate(() => {
    window.__walletListeners.get('users/admin/ownedItems').forEach(fn => fn({
      docs:[{id:'plant_small',data:()=>({quantity:2})}],
    }));
    location.hash = '/settings';
  });
  const backupDownload = page.waitForEvent('download');
  await page.locator('#export-btn').click();
  const downloaded = await backupDownload;
  const backup = JSON.parse(fs.readFileSync(await downloaded.path(), 'utf8'));
  assert.equal(backup.kind, 'server-wallet-reference');
  assert.deepEqual(backup.data.wallet, {coins:125,totalEarned:145});
  assert.equal(backup.data.room.owned.plant_small, 2);
  assert.ok(backup.data.tasks.some(task => task.title === 'Ôn Toán trên máy chủ'));
  assert.equal(await page.locator('#clear-all').count(), 0);
  assert.equal(await page.locator('#clear-sample').count(), 0);
  backup.data.settings.userName = 'Mochi sao lưu';
  backup.data.wallet.coins = 999999;
  const chooserPromise = page.waitForEvent('filechooser');
  await page.locator('#choose-backup').focus();
  await page.keyboard.press('Enter');
  await (await chooserPromise).setFiles({
    name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup)),
  });
  await page.getByRole('button',{name:'Áp dụng',exact:true}).click();
  await page.locator('#settings-form input[name=userName]').waitFor();
  assert.equal(await page.locator('#settings-form input[name=userName]').inputValue(), 'Mochi sao lưu');
  await page.locator('.header-coins').filter({hasText:'125 xu'}).waitFor();
  console.log('PASS: backup contains canonical balance and inventory; keyboard import restores preferences only');
  await page.evaluate(() => { location.hash = '/pomodoro'; });

  const remoteId = 'second-device-session-0001';
  await pushRow(actor + '/focusSessions/' + remoteId, {...session,resumedAt:Date.now()});
  await pushRow(walletPath, {version:1,balance:125,activeSessionId:remoteId});
  await page.locator('#pomo-state').getByText('Đang tập trung…').waitFor();
  await page.evaluate(() => window.__switchWalletUser());
  await pushRow(actor + '/focusSessions/' + remoteId, {...session,status:'paused',elapsedMs:600000});
  await page.locator('#pomo-feedback').filter({hasText:'Chưa tải được phiên tập trung'}).waitFor();
  assert.equal(await page.locator('#pomo-pause').isDisabled(), true);

  assert.deepEqual(errors, []);
  console.log('PASS: focus retry, server snapshots for pause/resume, account switch, and completion without local wallet credit');
  await page.evaluate(async () => {
    window.__failLoad = true;
    window.__changeAccount('offline-a');
    const {update} = await import('/js/state.js');
    update(s => {s.settings.userName='Tên riêng ngoại tuyến';});
    const {openModal} = await import('/js/components/modal.js');
    openModal({title:'Ghi chú riêng',content:'Nội dung riêng của A'});
    window.__changeAccount(null);
  });
  assert.equal(await page.getByRole('dialog',{name:'Ghi chú riêng'}).count(), 0);
  const name = async () => page.evaluate(async () => (await import('/js/state.js')).getState().settings.userName);
  assert.notEqual(await name(), 'Tên riêng ngoại tuyến');
  await page.evaluate(() => window.__changeAccount('offline-b'));
  assert.notEqual(await name(), 'Tên riêng ngoại tuyến');
  await page.evaluate(() => window.__changeAccount('offline-a'));
  assert.equal(await name(), 'Tên riêng ngoại tuyến');
  await page.evaluate(() => window.__changeAccount('offline-a','banned'));
  assert.notEqual(await name(), 'Tên riêng ngoại tuyến');
  assert.deepEqual(errors, []);
  console.log('PASS: offline account switch, modal dismissal and recovery of the owner draft');


 }finally{await browser?.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
