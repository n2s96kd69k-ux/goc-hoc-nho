import { collection, getDocs, orderBy, query } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseDb } from '../cloud.js';
import { toCatalogItem } from './catalog.js';

export async function listPublishedContent() {
  const db = firebaseDb();
  if (!db) return [];
  const rows = await getDocs(query(collection(db, 'vactMethods'), orderBy('createdAt', 'desc')));
  const items = [];
  for (const row of rows.docs) {
    try { items.push(toCatalogItem(row.data())); }
    catch { console.warn('Bỏ qua một mục V-ACT có dữ liệu không hợp lệ.'); }
  }
  return items;
}
