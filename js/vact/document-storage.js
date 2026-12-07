const databaseName='goc-hoc-nho.vact-documents';
let connection;

function openDatabase() {
  if (!connection) connection=new Promise((resolve,reject)=>{
    const request=indexedDB.open(databaseName,1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('workspace');
      request.result.createObjectStore('annotations');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(new Error('Kho tài liệu đang bận trong một tab khác.'));
  }).catch(error=>{connection=null;throw error;});
  return connection;
}

async function transaction(stores,mode,operation) {
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(stores,mode);
    let result;
    try {result=operation(tx);}
    catch(error){tx.abort();reject(error);return;}
    tx.oncomplete=()=>resolve(result?.result);
    tx.onabort=()=>reject(tx.error || new Error('Giao dịch lưu tài liệu bị gián đoạn.'));
  });
}

export const loadDocument=id=>transaction(['workspace'],'readonly',tx=>tx.objectStore('workspace').get(id));
export const loadLibrary=()=>transaction(['workspace'],'readonly',tx=>tx.objectStore('workspace').get('library'));
export const saveWorkspaceState=state=>transaction(['workspace'],'readwrite',tx=>tx.objectStore('workspace').put(state,'state'));
export const loadWorkspaceState=()=>transaction(['workspace'],'readonly',tx=>tx.objectStore('workspace').get('state'));

export function storeDocument(doc) {
  return transaction(['workspace'],'readwrite',tx=>{
    const workspace=tx.objectStore('workspace');
    const request=workspace.get('library');
    request.onsuccess=()=>{
      workspace.put([{id:doc.id,name:doc.name},...(request.result || [])],'library');
      workspace.put(doc,doc.id);
      workspace.put({id:doc.id,page:0,active:true},'state');
    };
  });
}

export const loadAnnotations=(id,page)=>transaction(['annotations'],'readonly',tx=>tx.objectStore('annotations').get([id,page]));
export const saveAnnotations=(id,page,objects)=>transaction(['annotations'],'readwrite',tx=>tx.objectStore('annotations').put(objects,[id,page]));
