const {chromium}=require('playwright');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname, '..');
const server=http.createServer((req,res)=>{
 const file=path.resolve(root,'.'+decodeURIComponent(req.url.split('?')[0]==='/'?'/index.html':req.url.split('?')[0]));
 if(!file.startsWith(root+'/')){res.writeHead(403).end();return;}
 fs.readFile(file,(err,data)=>{if(err){res.writeHead(404).end();return;}res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html');res.end(data);});
});
const fixtureCloud=role=>`
 let access={uid:'admin',role:'${role}',status:'active',ready:true,owner:true,adminCredits:0};let listener;
 const user={getIdToken:async()=> 'test-id-token',uid:'admin',email:'admin@example.test',displayName:'Admin'};
 export const OWNER_UID='admin';export const OWNER_ID='GHN-776J9W';export const firebaseDb=()=>({});export const getCurrentUser=()=>user;
 export const accountId=()=> 'GHN-ADMIN1';export const isCurrentAdmin=()=>access.role==='admin';export const getAccountAccess=()=>access;
 export const requireAdmin=async()=>isCurrentAdmin()?user:null;
 export function onAccountAccessChange(fn){listener=fn;setTimeout(()=>fn(access),0);return ()=>{};}
 window.__testRevoke=()=>{access={...access,role:'member'};listener(access);};
 export function onCloudAuthChange(fn){setTimeout(()=>fn(user),0);return ()=>{};}
 export const loadCloudState=async()=>null;export const saveCloudState=async()=>true;
 export const loginWithGoogle=async()=>user;export const loginWithEmail=async()=>user;export const registerWithEmail=async()=>user;export const logoutCloud=async()=>{};export const friendlyAuthError=e=>e.message;
`;
const fixtureService=`
 const rows=[{uid:'admin',displayName:'Người quản trị',email:'admin@example.test',photoURL:'',coins:200,role:'admin',status:'active',owner:true},{uid:'student',displayName:'Nguyễn Minh Anh',email:'student@example.test',publicId:'GHN-STUDENT',photoURL:'',coins:50,role:'member',status:'active',owner:false}];const logs=[];
 export const listUsers=async()=>({rows:rows.map(r=>({...r})),hasMore:false,cursor:null});
 export const resolveUser=async()=>({...rows[1]});export const listActivity=async()=>logs;
 export async function changeUser(p){const r=rows.find(r=>r.uid===p.uid);const before=r.coins;if(p.type==='coins-set')r.coins=p.value;else if(p.type==='coins-add')r.coins+=p.value;else r[p.type]=p.value;logs.unshift({...p,targetUid:p.uid,actorEmail:'admin@example.test',before,after:r.coins,createdAt:{toDate:()=>new Date()}});}
 export const adminError=e=>e.message;
`;
(async()=>{
 await new Promise(r=>server.listen(4319,'127.0.0.1',r));
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox']});
 try{
  for(const role of ['admin','member']){
   const context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/js/studyPresence.js',r=>r.fulfill({contentType:'application/javascript',body:'export const startStudyPresence=fn=>{fn(0);return ()=>{};};'}));
   await page.route('**/js/cloud.js',r=>r.fulfill({contentType:'application/javascript',body:fixtureCloud(role)}));
   await page.route('**/js/admin/announcements.js',r=>r.fulfill({contentType:'application/javascript',body:`const items=[];export const listAnnouncements=async()=>items;export const publishAnnouncement=async(id,content)=>{items.push({id,content,createdAt:{toDate:()=>new Date()}})};export const deleteAnnouncement=async(id)=>{items.splice(items.findIndex(i=>i.id===id),1)};`}));
   await page.route('**/js/admin/service.js',r=>r.fulfill({contentType:'application/javascript',body:fixtureService}));
   await page.route('https://www.gstatic.com/**',r=>r.fulfill({contentType:'application/javascript',body:`
    const published=new Map();
    export const query=x=>x,orderBy=()=>({}),limit=()=>({});
    export const collection=(db,...parts)=>parts.join('/'),doc=collection;
    export const getDocs=async ref=>({docs:ref==='vactMethods'?[...published.values()].map(data=>({data:()=>data})):[]});
    export const getDocFromServer=async()=>({exists:()=>false}),setDoc=async()=>{},deleteDoc=async()=>{},onSnapshot=()=>()=>{};
    export const serverTimestamp=()=>({toDate:()=>new Date()});
    export async function runTransaction(db,fn) {
      const tx={
        get:async ref=>({exists:()=>published.has(ref),data:()=>published.get(ref)}),
        set:(ref,data)=>published.set(ref,data),
      };
      await fn(tx);
      if(window.__dropVactResponse) {
        window.__dropVactResponse=false;
        throw Object.assign(new Error('Mất phản hồi'),{code:'unavailable'});
      }
    }
   `}));
   await page.route('https://fonts.**',r=>r.abort());
   await page.goto('http://127.0.0.1:4319/#/admin'+(role==='member'?'?tab=vact':''));
   if(role==='member'){
    await page.waitForURL('**/#/');assert.equal(await page.locator('.nav-admin').count(),0);assert.equal(await page.locator('.admin-shell').count(),0);console.log('PASS: member direct route redirects and management menu stays hidden');
   }else{
    await page.locator('.admin-table tbody tr').first().waitFor();assert.equal(await page.locator('.nav-admin').innerText(),'Quản Lý');
    await page.route('https://dark-tooth-7030.n2s96kd69k.workers.dev/api/status',r=>{assert.equal(r.request().headers().authorization,'Bearer test-id-token');return r.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,firestoreConnected:true,canonicalWalletExists:false})});});
    await page.locator('.admin-nav a[href="#/admin?tab=connection"]').click();
    await page.locator('#check-wallet-connection').click();
    await page.locator('#wallet-connection-status').filter({hasText:'Kết nối thành công'}).waitFor();
    const ai = {ready:true,active:null,configured:{openai:false,claude:false,grok:false},limits:{account:10,site:100}};
    await page.route('https://dark-tooth-7030.n2s96kd69k.workers.dev/api/vact/ai-settings',route=>{
      const request=route.request();
      assert.equal(request.headers().authorization,'Bearer test-id-token');
      if(request.method()==='POST'){
        const command=request.postDataJSON();
        if(command.action==='save-key'){
          assert.equal(command.apiKey,'mock-openai-key');
          ai.configured[command.provider]=true;
        }
        if(command.action==='activate')ai.active=command.provider;
        if(command.action==='remove-key'){ai.configured[command.provider]=false;ai.active=null;}
      }
      return route.fulfill({json:{ok:true,result:ai}});
    });
    await page.locator('.admin-nav a[href="#/admin?tab=vact-ai"]').click();
    const keyField=page.getByLabel('Khóa API',{exact:true});
    await keyField.fill('mock-openai-key');
    await page.getByRole('button',{name:'Lưu khóa',exact:true}).click();
    await page.getByRole('status').filter({hasText:'Đã lưu khóa API.'}).waitFor();
    assert.equal(await keyField.inputValue(),'');
    await page.getByLabel('AI đang dùng').selectOption('openai');
    await page.getByRole('button',{name:'Áp dụng',exact:true}).click();
    await page.getByRole('status').filter({hasText:'Đã bật nhận dạng bằng ChatGPT'}).waitFor();
    await page.getByRole('button',{name:'Xóa khóa',exact:true}).click();
    await page.locator('.modal [data-act="ok"]').click();
    await page.getByRole('status').filter({hasText:'Đã xóa khóa API.'}).waitFor();
    assert.equal(await page.getByLabel('AI đang dùng').inputValue(),'');
    console.log('PASS: save API key, activate provider, and remove active key');
    await page.locator('.admin-nav a[href="#/admin?tab=announcements"]').click();
    await page.locator('#announcement-form textarea').fill('Chúc mọi người học tốt <b>nhé</b>!');
    await page.locator('#announcement-form [type="submit"]').click();
    await page.locator('#announcement-list td').filter({hasText:'Chúc mọi người học tốt'}).waitFor();
    assert.equal(await page.locator('#announcement-list b').count(),0);
    await page.locator('[data-delete-announcement]').click();
    await page.locator('.modal [data-act="ok"]').click();
    await page.locator('#announcement-list .admin-empty').filter({hasText:'Chưa có thông báo'}).waitFor();
    console.log('PASS: publish announcement, safely render content and confirm deletion');
    await page.locator('.admin-nav a[href="#/admin?tab=vact"]').click();
    const vactForm = page.locator('#admin-vact-form');
    await page.evaluate(() => {
      window.__testClipboard = '';
      Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{
        writeText: async text => { window.__testClipboard = text; },
        readText: async () => {
          if (window.__denyClipboard) throw new DOMException('Denied', 'NotAllowedError');
          return window.__testClipboard;
        },
      }});
    });
    const textMenu = vactForm.getByRole('group',{name:'Thao tác văn bản'});
    const titleField = vactForm.getByLabel('Tên mục',{exact:true});
    assert.equal(await titleField.getAttribute('spellcheck'),'false');
    assert.equal(await vactForm.getByLabel('Cách làm nhanh',{exact:true}).getAttribute('spellcheck'),'false');
    await titleField.evaluate(field => {
      field.addEventListener('contextmenu',event=>{window.__vactNativeMenuCancelled=event.defaultPrevented;});
    });

    await titleField.fill('Mẹo');
    await titleField.click({position:{x:18,y:20}});
    assert.equal(await textMenu.isVisible(),false);
    await titleField.dblclick({position:{x:18,y:20}});
    assert.deepEqual(await titleField.evaluate(()=>getSelection().toString()),'Mẹo');
    await textMenu.getByRole('button',{name:'Sao chép'}).click();
    assert.equal(await page.evaluate(()=>window.__testClipboard),'Mẹo');

    await titleField.press('Shift+F10');
    const cut = textMenu.getByRole('button',{name:'Cắt',exact:true});
    assert.equal(await cut.evaluate(button=>document.activeElement===button),true);
    await cut.press('Enter');
    await page.waitForFunction(()=>document.querySelector('#admin-vact-form input[name="title"]').value==='');

    await titleField.click({button:'right'});
    assert.equal(await page.evaluate(()=>window.__vactNativeMenuCancelled),true);
    await textMenu.getByRole('button',{name:'Dán',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#admin-vact-form input[name="title"]').value==='Mẹo');

    await titleField.click({button:'right'});
    await textMenu.getByRole('button',{name:'Chọn tất cả'}).click();
    assert.deepEqual(await titleField.evaluate(()=>getSelection().toString()),'Mẹo');
    await page.evaluate(()=>{window.__denyClipboard=true;});
    await titleField.press('Shift+F10');
    await textMenu.getByRole('button',{name:'Dán',exact:true}).click();
    await page.getByText(/Trình duyệt chưa cấp quyền clipboard/).waitFor();
    assert.equal(await titleField.textContent(),'Mẹo');
    await titleField.press('Shift+F10');
    await page.keyboard.press('Escape');
    assert.equal(await textMenu.isVisible(),false);
    assert.equal(await titleField.evaluate(field=>document.activeElement===field),true);
    console.log('PASS: V-ACT text menu on text selection, right click, keyboard and denied clipboard');

    await vactForm.getByLabel('Phần thi').selectOption('math');
    await vactForm.getByLabel('Loại nội dung').selectOption('method');
    for (const [name,value] of Object.entries({
      title:'Tính nhanh <b>tỉ lệ</b>', type:'Ước lượng kiểm thử', recognition:'So phần trăm.',
      stepsText:'Chọn giá trị mốc.\nTính phần thay đổi.', conditions:'Mốc dương.', mistakes:'Nhầm mẫu số.',
      exampleQuestion:'100 tăng lên 125.', exampleStepsText:'125 − 100 = 25.\n25 / 100 = 25%.', exampleAnswer:'25%.',
    })) await vactForm.locator(`[data-vact-editor="${name}"],input[name="${name}"]:not([type=hidden])`).fill(value);
    const answerField = vactForm.getByLabel('Đáp án ví dụ',{exact:true});
    const preview = page.locator('#vact-preview-body');
    await answerField.selectText();
    await vactForm.getByRole('button',{name:'Đậm',exact:true}).click();
    await vactForm.getByRole('button',{name:'Nghiêng',exact:true}).click();
    const chooseColor = async (label, hex) => {
      const palette = vactForm.locator('details').filter({has:page.locator('summary').getByText(label,{exact:true})});
      await palette.locator('summary').click();
      await palette.getByRole('button',{name:label+' '+hex,exact:true}).first().click();
    };
    await chooseColor('Màu chữ','#4472C4');
    await chooseColor('Tô nền','#FFC000');
    assert.equal(await answerField.textContent(),'25%.');
    assert.equal(await answerField.evaluate(field=>getComputedStyle(field.querySelector('font[color], [style*="color:"]')).color),'rgb(68, 114, 196)');
    assert.equal(await preview.locator('[data-vact-tone="mark"] [data-vact-tone="color"], [data-vact-tone="color"] [data-vact-tone="mark"]').textContent(),'25%.');
    assert.equal(await preview.locator('strong em, em strong').textContent(),'25%.');
    await vactForm.getByRole('button',{name:'Xóa định dạng',exact:true}).click();
    assert.equal(await answerField.textContent(),'25%.');
    assert.equal(await preview.locator('[data-vact-tone]').count(),0);
    const textPalette = vactForm.locator('details').filter({has:page.locator('summary').getByText('Màu chữ',{exact:true})});
    await textPalette.locator('summary').click();
    await textPalette.locator('input[type=color]').fill('#a83760');
    await textPalette.getByRole('button',{name:'Áp dụng',exact:true}).click();
    await page.locator('#vact-preview-theme').selectOption('dark');
    assert.equal(await preview.locator('[data-vact-tone="color"]').evaluate(el=>getComputedStyle(el).color),'rgb(168, 55, 96)');
    await page.locator('#vact-preview-theme').selectOption('light');
    await page.evaluate(()=>window.__dropVactResponse=true);
    await vactForm.getByRole('button',{name:'Đăng nội dung'}).click();
    await vactForm.getByRole('alert').filter({hasText:'Mất phản hồi'}).waitFor();
    assert.equal(await vactForm.getByLabel('Tên mục').textContent(),'Tính nhanh <b>tỉ lệ</b>');
    await vactForm.getByRole('button',{name:'Thử đăng lại'}).click();
    await vactForm.getByRole('status').filter({hasText:'Đã đăng'}).waitFor();
    await page.getByRole('link',{name:'Mở ngân hàng'}).click();
    await page.getByRole('button',{name:'Danh mục V-ACT',exact:true}).click();
    const catalog = page.getByRole('region',{name:'Danh mục V-ACT'});
    const method = catalog.getByRole('radio',{name:'Phương pháp',exact:true});
    await method.focus();await page.keyboard.press('Space');
    await catalog.getByRole('combobox',{name:'Phần thi'}).selectOption('math');
    await catalog.getByRole('combobox',{name:'Dạng câu'}).selectOption('Ước lượng kiểm thử');
    await catalog.getByLabel('Tìm trong danh mục').fill('tinh nhanh');
    const entry = catalog.getByRole('button',{name:/Tính nhanh/});
    await entry.click();
    await page.locator('#vact-catalog').waitFor({state:'hidden'});
    await page.locator('#vact-detail #vact-detail-title').filter({hasText:'Tính nhanh <b>tỉ lệ</b>'}).waitFor();
    assert.equal(await page.locator('#vact-detail b').count(),0);
    const publishedColor = page.locator('#vact-detail [data-vact-tone="color"]');
    assert.equal(await publishedColor.textContent(),'25%.');
    assert.equal(await publishedColor.evaluate(el=>getComputedStyle(el).color),'rgb(168, 55, 96)');
    assert.deepEqual(await page.locator('.vact-example ol li').allTextContents(),['125 − 100 = 25.','25 / 100 = 25%.']);
    console.log('PASS: publish V-ACT, retry without duplication, filter and safely read the new method');
    await page.locator('.nav-admin').click();

    await page.locator('.admin-nav a[href="#/admin?tab=users"]').click();
    await page.locator('.admin-table tbody tr').first().waitFor();
    await page.locator('[data-index="1"][data-action="coins"]').click();await page.locator('#admin-change [name="amount"]').fill('80');await page.locator('#admin-change [name="reason"]').fill('Điều chỉnh kiểm thử');await page.locator('#admin-change [type="submit"]').click();await page.locator('.admin-table .admin-number').filter({hasText:'80'}).waitFor();
    await page.locator('.admin-nav a[href="#/admin?tab=coins"]').click();await page.locator('#admin-grant [name="target"]').fill('student@example.test');await page.locator('#admin-grant [name="amount"]').fill('20');await page.locator('#admin-grant [name="reason"]').fill('Thưởng sự kiện');await page.locator('#admin-grant [type="submit"]').click();await page.locator('#admin-change [type="submit"]').click();await page.waitForFunction(()=>!document.querySelector('#admin-change'));
    await page.locator('.admin-nav a[href="#/admin?tab=activity"]').click();await page.locator('.admin-table tbody tr').first().waitFor();assert.equal(await page.locator('.admin-table tbody tr').count(),2);

    await page.evaluate(() => { location.hash = '/settings'; });
    const darkToggle = page.getByRole('switch',{name:'Chế độ tối',exact:true});
    await darkToggle.focus();await page.keyboard.press('Space');
    await page.locator('.nav-admin').click();
    await page.locator('.admin-table tbody tr').first().waitFor();
    assert.equal(await page.locator('.admin-panel').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(41, 37, 51)');
    await page.locator('[data-index="1"][data-action="coins"]').click();
    await page.locator('#admin-change').waitFor();
    assert.equal(await page.locator('.modal').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(48, 43, 59)');
    await page.keyboard.press('Escape');
    await page.locator('#admin-change').waitFor({state:'detached'});
    await page.locator('.admin-nav a[href="#/admin?tab=vact"]').click();
    const stepsField = vactForm.getByLabel('Cách làm nhanh',{exact:true});
    await page.evaluate(()=>{window.__denyClipboard=false;window.__testClipboard='Bước 1\r\nBước 2';});
    await stepsField.press('Shift+F10');
    await textMenu.waitFor();
    assert.equal(await textMenu.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(48, 43, 59)');
    await textMenu.getByRole('button',{name:'Dán',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('#admin-vact-form input[name="stepsText"]').value==='Bước 1\nBước 2');
    console.log('PASS: dark mode in management, modal and text menu with multiline paste');
    await page.evaluate(()=>{Object.defineProperty(HTMLElement.prototype,'showPopover',{configurable:true,value:undefined});});
    await page.locator('.admin-nav a[href="#/admin?tab=activity"]').click();
    await page.locator('.admin-nav a[href="#/admin?tab=vact"]').click();
    await titleField.click({button:'right'});
    await textMenu.waitFor();
    await page.keyboard.press('Escape');
    await textMenu.waitFor({state:'hidden'});
    console.log('PASS: text menu also opens without the browser popover API');


    await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
    await page.evaluate(()=>window.__testRevoke());await page.waitForURL('**/#/');console.log('PASS: admin menu, edit coins, event grant confirmation, audit display, mobile layout, revocation redirect');
   }
   assert.deepEqual(errors,[]);await context.close();
  }
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;server.close();});
