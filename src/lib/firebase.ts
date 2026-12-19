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

// Non-reserved header name (Google Cloud / frontend proxies strip `x-google-*` headers)
export const WORKSPACE_TOKEN_HEADER = 'X-Workspace-Access-Token';

// Proactive expiry buffer before Google's ~60-minute OAuth access token expires
const WORKSPACE_TOKEN_TTL_MS = 50 * 60 * 1000;

// Strictly in-memory OAuth access token cache for Gmail & Drive calls (never localStorage)
let cachedWorkspaceAccessToken: string | null = null;
let cachedWorkspaceTokenAcquiredAt: number | null = null;

type TokenStatusListener = (hasToken: boolean) => void;
const tokenListeners = new Set<TokenStatusListener>();

function notifyTokenListeners(): void {
  const active = getCachedGoogleAccessToken() !== null;
  for (const listener of tokenListeners) {
    listener(active);
  }
}

function setCachedWorkspaceToken(token: string | null): void {
  const clean = token?.trim() ?? '';
  if (clean) {
    cachedWorkspaceAccessToken = clean;
    cachedWorkspaceTokenAcquiredAt = Date.now();
  } else {
    cachedWorkspaceAccessToken = null;
    cachedWorkspaceTokenAcquiredAt = null;
  }
  notifyTokenListeners();
}

export function clearCachedGoogleAccessToken(): void {
  setCachedWorkspaceToken(null);
}

export function subscribeWorkspaceTokenStatus(listener: TokenStatusListener): () => void {
  tokenListeners.add(listener);
  listener(getCachedGoogleAccessToken() !== null);
  return () => {
    tokenListeners.delete(listener);
  };
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    clearCachedGoogleAccessToken();
  }
});

function buildGoogleProvider(forceConsent: boolean): GoogleAuthProvider {
  if (!forceConsent) return googleAuthProvider;
  const freshProvider = new GoogleAuthProvider();
  for (const scope of GOOGLE_WORKSPACE_SCOPES) {
    freshProvider.addScope(scope);
  }
  freshProvider.setCustomParameters({ prompt: 'consent' });
  return freshProvider;
}

export async function signInWithGoogle(options?: { forceConsent?: boolean }): Promise<{
  user: User;
  gmailAccessToken: string | null;
}> {
  const provider = buildGoogleProvider(Boolean(options?.forceConsent));
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  setCachedWorkspaceToken(credential?.accessToken ?? null);
  return {
    user: result.user,
    gmailAccessToken: getCachedGoogleAccessToken(),
  };
}

export async function refreshGoogleWorkspaceAccess(options?: {
  forceConsent?: boolean;
}): Promise<string | null> {
  const { gmailAccessToken } = await signInWithGoogle(options);
  return gmailAccessToken;
}

export async function signOutGoogle(): Promise<void> {
  clearCachedGoogleAccessToken();
  await signOut(auth);
}

export function getCachedGoogleAccessToken(): string | null {
  if (!cachedWorkspaceAccessToken || cachedWorkspaceTokenAcquiredAt === null) {
    return null;
  }
  if (Date.now() - cachedWorkspaceTokenAcquiredAt > WORKSPACE_TOKEN_TTL_MS) {
    cachedWorkspaceAccessToken = null;
    cachedWorkspaceTokenAcquiredAt = null;
    return null;
  }
  return cachedWorkspaceAccessToken;
}

export function getCachedGmailAccessToken(): string | null {
  return getCachedGoogleAccessToken();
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
