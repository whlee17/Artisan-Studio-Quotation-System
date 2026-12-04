// In-memory Bearer token store — NEVER persisted to localStorage or sessionStorage
let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token && typeof token === 'string' ? token : null;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function clearLegacyBrowserAuthStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem('artisan_user');
    window.localStorage.removeItem('artisan_token');
    window.localStorage.removeItem('artisan_accounts');
    window.sessionStorage.removeItem('artisan_user');
    window.sessionStorage.removeItem('artisan_token');
    window.sessionStorage.removeItem('artisan_accounts');
  } catch {
    // Ignore storage access errors in restricted iframes
  }
}

export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (inMemoryAuthToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }
  return fetch(input, {
    ...init,
    headers,
  });
}
