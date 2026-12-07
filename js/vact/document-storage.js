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

export async function loadDocument(id) {
  const saved=await transaction(['workspace'],'readonly',tx=>tx.objectStore('workspace').get(id));
  if (!saved) return saved;
  const pages=saved.pages.map(({bytes,blob,width,height})=>({
    width,height,blob:blob || new Blob([bytes],{type:'image/jpeg'}),
  }));
  return {...saved,pages};
}
export const loadLibrary=()=>transaction(['workspace'],'readonly',tx=>tx.objectStore('workspace').get('library'));
export const saveWorkspaceState=state=>transaction(['workspace'],'readwrite',tx=>tx.objectStore('workspace').put(state,'state'));
export const loadWorkspaceState=()=>transaction(['workspace'],'readonly',tx=>tx.objectStore('workspace').get('state'));

export async function storeDocument(doc) {
  // Store bytes because some WebKit builds cannot write Blob values to IndexedDB.
  const pages=await Promise.all(doc.pages.map(async ({blob,width,height})=>({
    width,height,bytes:await blob.arrayBuffer(),
  })));
  return transaction(['workspace'],'readwrite',tx=>{
    const workspace=tx.objectStore('workspace');
    const request=workspace.get('library');
    request.onsuccess=()=>{
      workspace.put([{id:doc.id,name:doc.name},...(request.result || [])],'library');
      workspace.put({...doc,pages},doc.id);
      workspace.put({id:doc.id,page:0,active:true},'state');
    };
  });
}

export const loadAnnotations=(id,page)=>transaction(['annotations'],'readonly',tx=>tx.objectStore('annotations').get([id,page]));
export function saveAnnotations(id,page,objects) {
  return transaction(['workspace','annotations'],'readwrite',tx=>{
    const key=tx.objectStore('workspace').getKey(id);
    key.onsuccess=()=>{
      if (key.result===undefined) tx.abort();
      else tx.objectStore('annotations').put(objects,[id,page]);
    };
  });
}

export function deleteDocument(id) {
  return transaction(['workspace','annotations'],'readwrite',tx=>{
    const workspace=tx.objectStore('workspace');
    workspace.delete(id);
    const library=workspace.get('library');
    library.onsuccess=()=>workspace.put((library.result || []).filter(entry=>entry.id!==id),'library');
    const state=workspace.get('state');
    state.onsuccess=()=>{if (state.result?.id===id) workspace.delete('state');};
    tx.objectStore('annotations').delete(IDBKeyRange.bound([id,0],[id,Number.MAX_SAFE_INTEGER]));
  });
}
