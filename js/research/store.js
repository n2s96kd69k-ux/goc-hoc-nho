import * as firestore from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {firebaseDb, getCurrentUser, OWNER_UID} from '../cloud.js';
import {createStore} from './store-core.mjs?v=research-permanent-trash';

export function researchStore() {
  const uid = getCurrentUser()?.uid || '';
  return createStore(firestore, firebaseDb(), () => uid, {systemOwner:uid===OWNER_UID});
}
