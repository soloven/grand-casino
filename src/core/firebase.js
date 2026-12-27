import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getDatabase } from 'firebase/database';

export const firebaseConfig = {
  apiKey: 'AIzaSyDaXZAAbTg0TSbGT1DFYwxRjeHfIOQbdjs',
  authDomain: 'web-casino-7b94d.firebaseapp.com',
  databaseURL: 'https://web-casino-7b94d-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'web-casino-7b94d',
  storageBucket: 'web-casino-7b94d.firebasestorage.app',
  messagingSenderId: '879446320419',
  appId: '1:879446320419:web:76125d4905a81dad005896',
  measurementId: 'G-M4E62F9Z9D'
};

let app = null;
let auth = null;
let db = null;
let isFirebaseReady = false;

try {
  app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getDatabase(app);
  isFirebaseReady = true;
} catch {
  // 優雅降級為離線單機模式，不阻擋遊戲運行
  isFirebaseReady = false;
}

export { app, auth, db, isFirebaseReady };
