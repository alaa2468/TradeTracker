import { backendOrigin } from './backendOrigin';
import { configuredBackend } from './configuredBackend';

let token = '';
const listeners = new Set<() => void>();
export const currentToken = () => token;
export function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}
function setToken(value: string) {
  token = value;
  listeners.forEach(callback => callback());
}
export const signOut = () => setToken('');

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const credential = token;
  const auth = path.startsWith('/auth/');
  if (!auth && !credential) throw new Error('Please sign in again.');
  const url = configuredBackend();
  if (!url) throw new Error('Configure EXPO_PUBLIC_API_URL first.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), auth ? 60000 : 30000);
  try {
    const response = await fetch(backendOrigin(url) + path, {
      method, signal: controller.signal, credentials: 'omit', cache: 'no-store',
      headers: { ...(auth ? {} : { Authorization: 'Bearer ' + credential }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: JSON.stringify(body),
    });
    if (credential !== token) throw new Error('Account changed.');
    if (response.status === 401 && !auth) signOut();
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error ?? (response.status === 429 ? 'Too many attempts. Try again in one minute.' : 'Request failed (' + response.status + ').'));
    }
    return response.status === 204 ? undefined as T : await response.json();
  } finally { clearTimeout(timeout); }
}
export async function authenticate(register: boolean, email: string, password: string) {
  const result = await api<{token: string}>(register ? '/auth/register' : '/auth/login', 'POST', { email: email.trim(), password });
  if (!result.token) throw new Error('Invalid sign-in response.');
  setToken(result.token);
}
