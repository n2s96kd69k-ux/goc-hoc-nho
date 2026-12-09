import * as firestore from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {firebaseDb,getCurrentUser} from '../../cloud.js';
import {createPhase2Store} from './store-core.mjs?v=runtime';

export const phase2Store=()=>createPhase2Store(firestore,firebaseDb(),getCurrentUser()?.uid);
