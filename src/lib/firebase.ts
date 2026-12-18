import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);

export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/drive.file',
] as const;

export const googleAuthProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_WORKSPACE_SCOPES) {
  googleAuthProvider.addScope(scope);
}

// Strictly in-memory OAuth access token cache for Gmail & Drive calls (never localStorage)
let cachedWorkspaceAccessToken: string | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedWorkspaceAccessToken = null;
  }
});

export async function signInWithGoogle(): Promise<{
  user: User;
  gmailAccessToken: string | null;
}> {
  const result = await signInWithPopup(auth, googleAuthProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedWorkspaceAccessToken = credential?.accessToken ?? null;
  return {
    user: result.user,
    gmailAccessToken: cachedWorkspaceAccessToken,
  };
}

export async function refreshGoogleWorkspaceAccess(): Promise<string | null> {
  const { gmailAccessToken } = await signInWithGoogle();
  return gmailAccessToken;
}

export async function signOutGoogle(): Promise<void> {
  cachedWorkspaceAccessToken = null;
  await signOut(auth);
}

export function getCachedGoogleAccessToken(): string | null {
  return cachedWorkspaceAccessToken;
}

export function getCachedGmailAccessToken(): string | null {
  return cachedWorkspaceAccessToken;
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in to access private records.');
  }
  const idToken = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${idToken}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
