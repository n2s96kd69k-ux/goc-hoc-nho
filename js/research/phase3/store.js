import * as sdk from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {firebaseDb,getCurrentUser} from '../../cloud.js';
import {createExperimentStore} from './store-core.mjs?v=workflow';
export const experimentStore=()=>createExperimentStore(sdk,firebaseDb(),getCurrentUser()?.uid);
