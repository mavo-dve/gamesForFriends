import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  type User,
} from 'firebase/auth';
import { ref, set, get } from 'firebase/database';
import { auth, db } from '../firebase';

// L'account è solo username + password. Firebase vuole un'email,
// quindi ne costruiamo una finta e mai usata a partire dallo username.
const FAKE_DOMAIN = 'players.gamehub.example.com';
const toEmail = (username: string) => `${username.toLowerCase()}@${FAKE_DOMAIN}`;

export const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;

export interface Me {
  uid: string;
  name: string;
}

let current: Me | null = null;
// durante la registrazione onAuthStateChanged scatta prima che il nome sia salvato
let pendingName: string | null = null;
export const me = () => current;

function errorMessage(code: string): string {
  switch (code) {
    case 'auth/email-already-in-use': return 'Questo username è già preso.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found': return 'Username o password sbagliati.';
    case 'auth/weak-password': return 'La password deve avere almeno 6 caratteri.';
    case 'auth/too-many-requests': return 'Troppi tentativi, riprova tra qualche minuto.';
    case 'auth/network-request-failed': return 'Sei offline o la rete non risponde.';
    default: return 'Qualcosa è andato storto, riprova.';
  }
}

export async function register(username: string, password: string): Promise<void> {
  if (!USERNAME_RE.test(username)) throw new Error('Username: 3-16 caratteri, solo lettere, numeri e _');
  pendingName = username;
  try {
    const cred = await createUserWithEmailAndPassword(auth, toEmail(username), password);
    await updateProfile(cred.user, { displayName: username });
    await set(ref(db, `users/${cred.user.uid}`), { name: username, createdAt: Date.now() });
    current = { uid: cred.user.uid, name: username };
  } catch (e: any) {
    throw new Error(e?.code ? errorMessage(e.code) : e?.message);
  } finally {
    pendingName = null;
  }
}

export async function login(username: string, password: string): Promise<void> {
  try {
    await signInWithEmailAndPassword(auth, toEmail(username.trim()), password);
  } catch (e: any) {
    throw new Error(errorMessage(e?.code ?? ''));
  }
}

export const logout = () => signOut(auth);

async function resolveName(u: User): Promise<string> {
  if (pendingName) return pendingName;
  if (u.displayName) return u.displayName;
  const snap = await get(ref(db, `users/${u.uid}/name`));
  return snap.val() ?? u.email?.split('@')[0] ?? 'Giocatore';
}

/** Chiama cb ogni volta che l'utente entra/esce. */
export function watchAuth(cb: (m: Me | null) => void) {
  return onAuthStateChanged(auth, async (u) => {
    current = u ? { uid: u.uid, name: await resolveName(u) } : null;
    cb(current);
  });
}
