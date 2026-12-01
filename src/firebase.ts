import { initializeApp } from 'firebase/app';
import { getAuth, connectAuthEmulator } from 'firebase/auth';
import { getDatabase, connectDatabaseEmulator, ref, onValue } from 'firebase/database';
import { firebaseConfig } from './firebase-config';

const useEmulator = import.meta.env.VITE_USE_EMULATOR === '1';

const config = useEmulator
  ? { apiKey: 'demo-key', projectId: 'demo-gamehub', databaseURL: 'http://127.0.0.1:9000?ns=demo-gamehub-default-rtdb' }
  : firebaseConfig;

export const isConfigured = useEmulator || !firebaseConfig.apiKey.includes('INCOLLA');

export const app = initializeApp(config);
export const auth = getAuth(app);
export const db = getDatabase(app);

if (useEmulator) {
  // gli emulatori ascoltano su 127.0.0.1; da un altro dispositivo in rete si usa l'IP del Mac
  const host = !location.hostname || location.hostname === 'localhost' ? '127.0.0.1' : location.hostname;
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectDatabaseEmulator(db, host, 9000);
}

// Differenza tra orologio locale e orologio del server Firebase:
// serve perché il timer dei 15s sia uguale per tutti.
let offset = 0;
onValue(ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });
export const serverNow = () => Date.now() + offset;
