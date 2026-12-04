import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, sanitizeObject } from './firebase';
import { UserAccount, UserRole } from '../types';
import { DEFAULT_CATEGORIES, DEFAULT_SETTINGS, DEFAULT_STANDARD_ITEMS } from '../defaults';

export const DB_PATH = process.env.VERCEL ? '/tmp/db.json' : path.join(process.cwd(), 'db.json');

// Ephemeral fallback signing key only when no server-side env secrets are configured
const IN_MEMORY_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

function getServerMasterSecret(): string {
  const explicitSession = (process.env.SESSION_SECRET || '').trim();
  if (explicitSession) return explicitSession;

  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const adminPasscode = (process.env.ADMIN_PASSCODE || '').trim();
  const parts = [cronSecret, adminPasscode].filter(Boolean);
  if (parts.length > 0) {
    return crypto
      .createHash('sha256')
      .update(`artisan-master-v1:${parts.join('::')}`)
      .digest('hex');
  }
  return IN_MEMORY_SESSION_SECRET;
}

function getSessionSecret(): string {
  return crypto
    .createHmac('sha256', getServerMasterSecret())
    .update('artisan-session-signing-v1')
    .digest('hex');
}

function getVaultKeyCandidates(): Buffer[] {
  const explicitSession = (process.env.SESSION_SECRET || '').trim();
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  const adminPasscode = (process.env.ADMIN_PASSCODE || '').trim();

  const candidates: string[] = [];
  if (explicitSession) candidates.push(explicitSession);
  const combined = [cronSecret, adminPasscode].filter(Boolean);
  if (combined.length > 0) {
    candidates.push(
      crypto.createHash('sha256').update(`artisan-master-v1:${combined.join('::')}`).digest('hex')
    );
  }
  if (cronSecret) candidates.push(cronSecret);
  if (adminPasscode) candidates.push(adminPasscode);
  if (candidates.length === 0) candidates.push(IN_MEMORY_SESSION_SECRET);

  const unique = Array.from(new Set(candidates));
  return unique.map((secret) =>
    crypto.createHash('sha256').update(`artisan-auth-vault-v1:${secret}`).digest()
  );
}

interface EncryptedVaultDoc {
  v: number;
  iv: string;
  tag: string;
  payload: string;
}

function encryptVaultAccount(account: StoredCredentialAccount): EncryptedVaultDoc | null {
  try {
    const key = getVaultKeyCandidates()[0];
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = JSON.stringify(account);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      v: 1,
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      payload: encrypted.toString('hex'),
    };
  } catch {
    return null;
  }
}

function decryptVaultAccount(raw: any): StoredCredentialAccount | null {
  if (!raw || typeof raw !== 'object' || raw.v !== 1) return null;
  if (typeof raw.iv !== 'string' || typeof raw.tag !== 'string' || typeof raw.payload !== 'string') {
    return null;
  }

  for (const key of getVaultKeyCandidates()) {
    try {
      const iv = Buffer.from(raw.iv, 'hex');
      const tag = Buffer.from(raw.tag, 'hex');
      const ciphertext = Buffer.from(raw.payload, 'hex');
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      const parsed = JSON.parse(decrypted) as StoredCredentialAccount;
      if (parsed && typeof parsed.username === 'string' && typeof parsed.passwordHash === 'string') {
        return parsed;
      }
    } catch {
      // Try next candidate key if a secret was rotated or added
    }
  }
  return null;
}

async function saveVaultAccountToFirestore(account: StoredCredentialAccount): Promise<void> {
  const normUsername = account.username.trim().toLowerCase();
  if (!normUsername) return;
  const encryptedDoc = encryptVaultAccount(account);
  if (!encryptedDoc) return;
  try {
    await setDoc(doc(db, 'auth_vault', normUsername), encryptedDoc);
  } catch (err) {
    console.warn(`[AuthServer] Failed to persist encrypted auth_vault/${normUsername}:`, err);
  }
}

async function loadVaultAccountFromFirestore(username: string): Promise<StoredCredentialAccount | null> {
  const normUsername = username.trim().toLowerCase();
  if (!normUsername) return null;
  try {
    const snap = await getDocFromServer(doc(db, 'auth_vault', normUsername));
    if (!snap.exists()) return null;
    const decrypted = decryptVaultAccount(snap.data());
    if (!decrypted) return null;

    // Warm local db.json cache
    const serverDB = loadServerDB();
    const idx = serverDB.accounts.findIndex((a) => a.username.trim().toLowerCase() === normUsername);
    if (idx >= 0) {
      serverDB.accounts[idx] = decrypted;
    } else {
      serverDB.accounts.push(decrypted);
    }
    saveServerDB(serverDB);
    return decrypted;
  } catch {
    return null;
  }
}

async function deleteVaultAccountFromFirestore(username: string): Promise<void> {
  const normUsername = username.trim().toLowerCase();
  if (!normUsername) return;
  try {
    await deleteDoc(doc(db, 'auth_vault', normUsername));
  } catch {}
}

export interface StoredCredentialAccount {
  username: string;
  passwordHash: string;
  role: UserRole;
  displayName: string;
  department?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ServerDBStructure {
  accounts: StoredCredentialAccount[];
  quotes: any[];
  categories: string[];
  library: any;
  settings: any;
}

let inMemoryDB: ServerDBStructure | null = null;

// --- PASSWORD HASHING (Node crypto.scrypt + timingSafeEqual) ---
export function hashPassword(password: string): string {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const expected = Buffer.from(hashHex, 'hex');
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    if (expected.length !== derived.length) return false;
    return crypto.timingSafeEqual(expected, derived);
  } catch {
    return false;
  }
}

// --- HMAC-SHA256 SIGNED SESSION TOKENS ---
export interface VerifiedTokenPayload {
  sub: string;
  role: UserRole;
  iat: number;
  exp: number;
}

const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours

export function signSessionToken(username: string, role: UserRole): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: VerifiedTokenPayload = {
    sub: username.trim().toLowerCase(),
    role,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getSessionSecret())
    .update(`v1.${payloadB64}`)
    .digest('base64url');
  return `v1.${payloadB64}.${sigB64}`;
}

export function verifySessionToken(token: string): VerifiedTokenPayload | null {
  if (typeof token !== 'string' || !token.startsWith('v1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(`v1.${payloadB64}`)
      .digest('base64url');

    const providedBuf = Buffer.from(sigB64, 'utf-8');
    const expectedBuf = Buffer.from(expectedSig, 'utf-8');
    if (providedBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as VerifiedTokenPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload || typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return null;
    if (payload.exp <= nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}

// --- SANITIZATION HELPERS ---
export function sanitizeUserForClient(raw: any): UserAccount {
  if (!raw || typeof raw !== 'object') {
    return {
      username: '',
      role: 'staff',
      displayName: '',
      createdAt: new Date().toISOString(),
    };
  }
  const { password, passwordHash, passwordSalt, ...rest } = raw;
  return {
    ...rest,
    username: typeof raw.username === 'string' ? raw.username.trim() : '',
    role: raw.role === 'admin' || raw.role === 'staff' || raw.role === 'user' ? raw.role : 'staff',
    displayName: typeof raw.displayName === 'string' && raw.displayName.trim()
      ? raw.displayName.trim()
      : (typeof raw.username === 'string' ? raw.username.trim() : ''),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
}

export function sanitizeUserForDirectory(raw: any): UserAccount {
  const clean = sanitizeUserForClient(raw);
  return {
    username: clean.username,
    role: clean.role,
    displayName: clean.displayName,
    createdAt: clean.createdAt,
    department: clean.department || clean.profile?.department,
    profile: clean.profile?.calendarColor
      ? { calendarColor: clean.profile.calendarColor, department: clean.profile?.department }
      : undefined,
  };
}

// --- SERVER CREDENTIAL STORE (NO PLAINTEXT PASSWORDS) ---
function createEmptyDB(): ServerDBStructure {
  return {
    accounts: [],
    quotes: [],
    categories: DEFAULT_CATEGORIES,
    library: DEFAULT_STANDARD_ITEMS,
    settings: DEFAULT_SETTINGS,
  };
}

export function loadServerDB(): ServerDBStructure {
  if (inMemoryDB) return inMemoryDB;

  try {
    if (!fs.existsSync(DB_PATH)) {
      const empty = createEmptyDB();
      saveServerDB(empty);
      return empty;
    }

    const content = fs.readFileSync(DB_PATH, 'utf-8');
    const parsed = JSON.parse(content);
    let mutated = false;

    const rawAccounts = Array.isArray(parsed.accounts) ? parsed.accounts : [];
    const normalizedAccounts: StoredCredentialAccount[] = [];

    for (const acc of rawAccounts) {
      if (!acc || typeof acc.username !== 'string' || !acc.username.trim()) {
        mutated = true;
        continue;
      }
      let passwordHash = typeof acc.passwordHash === 'string' ? acc.passwordHash : '';
      // Automatically upgrade any legacy plaintext password in db.json to scrypt hash and strip plaintext
      if (!passwordHash && typeof acc.password === 'string' && acc.password.length > 0) {
        passwordHash = hashPassword(acc.password);
        mutated = true;
      }
      if ('password' in acc) {
        mutated = true;
      }
      if (!passwordHash) {
        // Account entry without a credential hash cannot authenticate; keep only if hashed
        continue;
      }
      normalizedAccounts.push({
        username: acc.username.trim(),
        passwordHash,
        role: acc.role === 'admin' ? 'admin' : 'staff',
        displayName: acc.displayName || acc.username.trim(),
        department: acc.department,
        createdAt: acc.createdAt || new Date().toISOString(),
        updatedAt: acc.updatedAt,
      });
    }

    const dbObj: ServerDBStructure = {
      accounts: normalizedAccounts,
      quotes: Array.isArray(parsed.quotes) ? parsed.quotes : [],
      categories: Array.isArray(parsed.categories) ? parsed.categories : DEFAULT_CATEGORIES,
      library: parsed.library || DEFAULT_STANDARD_ITEMS,
      settings: parsed.settings || DEFAULT_SETTINGS,
    };

    if (mutated) {
      saveServerDB(dbObj);
    }

    return dbObj;
  } catch (error) {
    console.error('[AuthServer] Failed to parse db.json, using in-memory store:', error);
    const fallback = createEmptyDB();
    inMemoryDB = fallback;
    return fallback;
  }
}

export function saveServerDB(data: ServerDBStructure): void {
  // Guarantee zero plaintext passwords ever reach disk
  const cleanData: ServerDBStructure = {
    ...data,
    accounts: (data.accounts || []).map((a) => ({
      username: a.username.trim(),
      passwordHash: a.passwordHash,
      role: a.role === 'admin' ? 'admin' : 'staff',
      displayName: a.displayName || a.username.trim(),
      department: a.department,
      createdAt: a.createdAt || new Date().toISOString(),
      updatedAt: a.updatedAt,
    })),
  };

  if (inMemoryDB) {
    inMemoryDB = cleanData;
    return;
  }

  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(cleanData, null, 2), 'utf-8');
  } catch (error) {
    console.warn('[AuthServer] Failed to write db.json, switching to in-memory mode:', error);
    inMemoryDB = cleanData;
  }
}

// --- ONE-TIME MIGRATION OF LEGACY FIRESTORE PLAINTEXT PASSWORDS ---
let migrationPromise: Promise<void> | null = null;

export async function migrateLegacyFirestoreUsers(): Promise<void> {
  if (migrationPromise) return migrationPromise;

  migrationPromise = (async () => {
    try {
      const usersSnap = await getDocs(collection(db, 'users'));
      const serverDB = loadServerDB();
      let dbChanged = false;

      for (const userDoc of usersSnap.docs) {
        const data = userDoc.data() as any;
        if (!data || typeof data !== 'object') continue;
        const uname = (data.username || userDoc.id || '').trim();
        if (!uname) continue;
        const normUname = uname.toLowerCase();

        const hasLegacyPlaintext = typeof data.password === 'string' && data.password.length > 0;
        const hasAnyCredentialField =
          'password' in data || 'passwordHash' in data || 'passwordSalt' in data;

        if (hasLegacyPlaintext) {
          const existingIdx = serverDB.accounts.findIndex(
            (a) => a.username.trim().toLowerCase() === normUname
          );
          const migratedAcc: StoredCredentialAccount = {
            username: uname,
            passwordHash: hashPassword(data.password),
            role: data.role === 'admin' ? 'admin' : 'staff',
            displayName: data.displayName || uname,
            department: data.department,
            createdAt: data.createdAt || new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          if (existingIdx === -1) {
            serverDB.accounts.push(migratedAcc);
            dbChanged = true;
          }
          await saveVaultAccountToFirestore(migratedAcc);
        }

        // Strip all password fields from Firestore users collection immediately
        if (hasAnyCredentialField) {
          try {
            await updateDoc(doc(db, 'users', userDoc.id), {
              password: deleteField(),
              passwordHash: deleteField(),
              passwordSalt: deleteField(),
            });
            console.log(`[Auth Migration] Stripped legacy password fields from Firestore users/${userDoc.id}`);
          } catch (stripErr) {
            console.warn(`[Auth Migration] Failed to strip password from users/${userDoc.id}:`, stripErr);
          }
        }
      }

      if (dbChanged) {
        saveServerDB(serverDB);
      }
    } catch (err) {
      console.warn('[Auth Migration] Skipped Firestore user migration (offline or unavailable):', err);
    } finally {
      // Allow re-check later if needed after offline period
      setTimeout(() => {
        migrationPromise = null;
      }, 60 * 1000);
    }
  })();

  return migrationPromise;
}

// --- LOGIN BRUTE-FORCE RATE LIMITER ---
interface LoginAttemptState {
  failedAttempts: number;
  lockoutUntil: number;
  lastAttemptAt: number;
}

const loginAttemptsMap = new Map<string, LoginAttemptState>();
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 10 * 60 * 1000;

export function getLoginAttemptStatus(key: string): { locked: boolean; remainingSeconds: number; failedAttempts: number } {
  const entry = loginAttemptsMap.get(key);
  if (!entry) return { locked: false, remainingSeconds: 0, failedAttempts: 0 };
  const now = Date.now();
  if (entry.lockoutUntil > now) {
    return {
      locked: true,
      remainingSeconds: Math.ceil((entry.lockoutUntil - now) / 1000),
      failedAttempts: entry.failedAttempts,
    };
  }
  if (entry.lockoutUntil > 0 && entry.lockoutUntil <= now) {
    loginAttemptsMap.delete(key);
    return { locked: false, remainingSeconds: 0, failedAttempts: 0 };
  }
  return { locked: false, remainingSeconds: 0, failedAttempts: entry.failedAttempts };
}

export function recordFailedLoginAttempt(key: string): { locked: boolean; remainingSeconds: number; failedAttempts: number } {
  const now = Date.now();
  const prev = loginAttemptsMap.get(key);
  const nextCount = (prev ? prev.failedAttempts : 0) + 1;
  const lockoutUntil = nextCount >= MAX_LOGIN_ATTEMPTS ? now + LOCKOUT_DURATION_MS : 0;

  loginAttemptsMap.set(key, {
    failedAttempts: nextCount,
    lockoutUntil,
    lastAttemptAt: now,
  });

  if (loginAttemptsMap.size > 5000) {
    for (const [k, v] of loginAttemptsMap.entries()) {
      if (now - v.lastAttemptAt > 60 * 60 * 1000 && v.lockoutUntil < now) {
        loginAttemptsMap.delete(k);
      }
    }
  }

  return {
    locked: lockoutUntil > now,
    remainingSeconds: lockoutUntil > now ? Math.ceil((lockoutUntil - now) / 1000) : 0,
    failedAttempts: nextCount,
  };
}

export function clearFailedLoginAttempts(key: string): void {
  loginAttemptsMap.delete(key);
}

// --- SETUP & CREDENTIAL OPERATIONS ---
export function getEnvAdminPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

export async function findCredentialAccount(usernameInput: string): Promise<StoredCredentialAccount | null> {
  const normUsername = usernameInput.trim().toLowerCase();
  if (!normUsername) return null;

  const serverDB = loadServerDB();
  const localAcc = serverDB.accounts.find((a) => a.username.trim().toLowerCase() === normUsername);
  if (localAcc && localAcc.passwordHash) {
    return localAcc;
  }

  return loadVaultAccountFromFirestore(normUsername);
}

export async function getAuthSetupStatus(): Promise<{
  needsAdminSetup: boolean;
  hasVaultAdmin: boolean;
  hasEnvAdminPasscode: boolean;
}> {
  await migrateLegacyFirestoreUsers();
  const serverDB = loadServerDB();
  let hasAdminInStore = serverDB.accounts.some((a) => a.role === 'admin' && Boolean(a.passwordHash));

  if (!hasAdminInStore) {
    // Check persistent encrypted auth_vault for any existing admin account
    const knownAdmins = new Set<string>(['whlee', 'king', 'mat']);
    try {
      const usersSnap = await getDocsFromServer(collection(db, 'users'));
      usersSnap.forEach((d) => {
        const data = d.data() as any;
        if (data?.role === 'admin') {
          knownAdmins.add((data.username || d.id || '').trim().toLowerCase());
        }
      });
    } catch {}

    for (const adminId of knownAdmins) {
      if (!adminId) continue;
      const vaultAcc = await loadVaultAccountFromFirestore(adminId);
      if (vaultAcc && vaultAcc.role === 'admin' && vaultAcc.passwordHash) {
        hasAdminInStore = true;
        break;
      }
    }
  }

  const hasEnvAdminPasscode = getEnvAdminPasscode().length > 0;
  return {
    needsAdminSetup: !hasAdminInStore && !hasEnvAdminPasscode,
    hasVaultAdmin: hasAdminInStore,
    hasEnvAdminPasscode,
  };
}

export async function claimInitialAdmin(
  usernameInput: string,
  passwordInput: string,
  displayNameInput?: string
): Promise<{ token: string; user: UserAccount }> {
  const status = await getAuthSetupStatus();
  if (!status.needsAdminSetup) {
    throw new Error('管理員已完成初始化設定，無法重複執行首次設定。');
  }

  const cleanUsername = usernameInput.trim();
  const normUsername = cleanUsername.toLowerCase();
  if (!/^[a-zA-Z0-9_-]{2,32}$/.test(normUsername)) {
    throw new Error('管理員帳號格式無效（僅限 2–32 位英文字母、數字、底線或連字號）。');
  }
  if (typeof passwordInput !== 'string' || passwordInput.length < 6) {
    throw new Error('管理員密碼長度至少需 6 個字元。');
  }

  const nowIso = new Date().toISOString();
  const displayName = (displayNameInput || '').trim() || `管理員 ${cleanUsername}`;
  const passwordHash = hashPassword(passwordInput);

  const newCredAcc: StoredCredentialAccount = {
    username: cleanUsername,
    passwordHash,
    role: 'admin',
    displayName,
    department: 'admin',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const serverDB = loadServerDB();
  serverDB.accounts = serverDB.accounts.filter((a) => a.username.toLowerCase() !== normUsername);
  serverDB.accounts.unshift(newCredAcc);
  saveServerDB(serverDB);
  await saveVaultAccountToFirestore(newCredAcc);

  const publicProfile: UserAccount = {
    username: cleanUsername,
    role: 'admin',
    displayName,
    department: 'admin',
    createdAt: nowIso,
  };

  try {
    await setDoc(doc(db, 'users', normUsername), sanitizeObject(publicProfile), { merge: true });
  } catch (err) {
    console.warn('[AuthServer] Failed to sync initial admin profile to Firestore:', err);
  }

  const token = signSessionToken(cleanUsername, 'admin');
  return { token, user: sanitizeUserForClient(publicProfile) };
}

export async function verifyUserCredentialsAndIssueSession(
  usernameInput: string,
  passwordInput: string
): Promise<{ token: string; user: UserAccount } | null> {
  await migrateLegacyFirestoreUsers();

  const normUsername = usernameInput.trim().toLowerCase();
  if (!normUsername || typeof passwordInput !== 'string' || passwordInput.length === 0) {
    return null;
  }

  const storedAccount = await findCredentialAccount(normUsername);

  // Check process.env.ADMIN_PASSCODE override for primary admin 'whlee'
  const envPasscode = getEnvAdminPasscode();
  const inputBuf = Buffer.from(passwordInput, 'utf-8');
  const envBuf = Buffer.from(envPasscode, 'utf-8');
  const isEnvAdminMatch =
    envPasscode.length > 0 &&
    normUsername === 'whlee' &&
    inputBuf.length === envBuf.length &&
    crypto.timingSafeEqual(inputBuf, envBuf);

  let authenticated = false;
  if (isEnvAdminMatch) {
    authenticated = true;
    // Persist initial scrypt credential to encrypted auth_vault if whlee had none yet
    if (!storedAccount) {
      const nowIso = new Date().toISOString();
      const bootstrapAcc: StoredCredentialAccount = {
        username: 'whlee',
        passwordHash: hashPassword(passwordInput),
        role: 'admin',
        displayName: '管理員 whlee',
        department: 'admin',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const serverDB = loadServerDB();
      serverDB.accounts = serverDB.accounts.filter((a) => a.username.toLowerCase() !== 'whlee');
      serverDB.accounts.unshift(bootstrapAcc);
      saveServerDB(serverDB);
      await saveVaultAccountToFirestore(bootstrapAcc);
    }
  } else if (storedAccount && verifyPassword(passwordInput, storedAccount.passwordHash)) {
    authenticated = true;
  }

  if (!authenticated) {
    return null;
  }

  // Fetch latest non-secret profile from Firestore (if available)
  let firestoreProfile: UserAccount | null = null;
  try {
    const userDoc = await getDocFromServer(doc(db, 'users', normUsername));
    if (userDoc.exists()) {
      const data = userDoc.data() as any;
      firestoreProfile = sanitizeUserForClient(data);
      // Safety net: if password still existed on doc, strip it
      if ('password' in data || 'passwordHash' in data || 'passwordSalt' in data) {
        await updateDoc(doc(db, 'users', normUsername), {
          password: deleteField(),
          passwordHash: deleteField(),
          passwordSalt: deleteField(),
        }).catch(() => {});
      }
    } else if (isEnvAdminMatch) {
      // Ensure env-configured admin has a Firestore profile
      const newAdminProfile: UserAccount = {
        username: 'whlee',
        role: 'admin',
        displayName: '管理員 whlee',
        department: 'admin',
        createdAt: new Date().toISOString(),
      };
      await setDoc(doc(db, 'users', 'whlee'), sanitizeObject(newAdminProfile), { merge: true }).catch(() => {});
      firestoreProfile = newAdminProfile;
    } else {
      // Account was deleted from Firestore users collection -> deny login
      return null;
    }
  } catch {
    // Firestore unreachable: fall back to serverDB metadata
    if (storedAccount) {
      firestoreProfile = sanitizeUserForClient({
        username: storedAccount.username,
        role: storedAccount.role,
        displayName: storedAccount.displayName,
        department: storedAccount.department,
        createdAt: storedAccount.createdAt,
      });
    } else if (isEnvAdminMatch) {
      firestoreProfile = {
        username: 'whlee',
        role: 'admin',
        displayName: '管理員 whlee',
        department: 'admin',
        createdAt: new Date().toISOString(),
      };
    }
  }

  if (!firestoreProfile) return null;

  const finalUser = sanitizeUserForClient(firestoreProfile);
  const token = signSessionToken(finalUser.username, finalUser.role);
  return { token, user: finalUser };
}

export async function resolveVerifiedUserFromToken(token: string): Promise<UserAccount | null> {
  const payload = verifySessionToken(token);
  if (!payload) return null;

  const normUsername = payload.sub.trim().toLowerCase();

  try {
    const userDoc = await getDocFromServer(doc(db, 'users', normUsername));
    if (!userDoc.exists()) {
      return null; // User deleted on server
    }
    return sanitizeUserForClient(userDoc.data());
  } catch {
    const serverDB = loadServerDB();
    const acc = serverDB.accounts.find((a) => a.username.trim().toLowerCase() === normUsername);
    if (acc) {
      return sanitizeUserForClient(acc);
    }
    if (normUsername === 'whlee' && getEnvAdminPasscode().length > 0) {
      return {
        username: 'whlee',
        role: 'admin',
        displayName: '管理員 whlee',
        createdAt: new Date().toISOString(),
      };
    }
    return null;
  }
}

export async function listAccountsSanitized(): Promise<UserAccount[]> {
  await migrateLegacyFirestoreUsers();
  const usersMap = new Map<string, UserAccount>();

  try {
    const snap = await getDocsFromServer(collection(db, 'users'));
    snap.forEach((d) => {
      const clean = sanitizeUserForClient(d.data());
      if (clean.username) {
        usersMap.set(clean.username.toLowerCase(), clean);
      }
    });
  } catch {
    const serverDB = loadServerDB();
    for (const acc of serverDB.accounts) {
      const clean = sanitizeUserForClient(acc);
      usersMap.set(clean.username.toLowerCase(), clean);
    }
  }

  const list = Array.from(usersMap.values());
  list.sort((a, b) => {
    if (a.username.toLowerCase() === 'whlee') return -1;
    if (b.username.toLowerCase() === 'whlee') return 1;
    return a.username.localeCompare(b.username);
  });
  return list;
}

export async function createAccountSecure(input: {
  username: string;
  password: string;
  role: UserRole;
  displayName?: string;
  department?: string;
}): Promise<UserAccount> {
  const cleanUsername = input.username.trim();
  const normUsername = cleanUsername.toLowerCase();
  if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(normUsername)) {
    throw new Error('帳號格式不正確（請使用 2–32 位英文字母、數字、底線、點或連字號）');
  }
  if (typeof input.password !== 'string' || input.password.length < 4) {
    throw new Error('密碼長度至少需 4 個字元');
  }

  const serverDB = loadServerDB();
  const existingInServer = serverDB.accounts.some((a) => a.username.toLowerCase() === normUsername);
  if (existingInServer) {
    throw new Error('此帳號已存在');
  }

  try {
    const existingDoc = await getDoc(doc(db, 'users', normUsername));
    if (existingDoc.exists()) {
      throw new Error('此帳號已存在於雲端資料庫');
    }
  } catch (err: any) {
    if (err?.message?.includes('已存在')) throw err;
  }

  const nowIso = new Date().toISOString();
  const role: UserRole = input.role === 'admin' ? 'admin' : 'staff';
  const displayName = (input.displayName || '').trim() || cleanUsername;
  const department = input.department || 'admin';

  const credRecord: StoredCredentialAccount = {
    username: cleanUsername,
    passwordHash: hashPassword(input.password),
    role,
    displayName,
    department,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  serverDB.accounts.push(credRecord);
  saveServerDB(serverDB);
  await saveVaultAccountToFirestore(credRecord);

  const publicAccount: UserAccount = {
    username: cleanUsername,
    role,
    displayName,
    department,
    createdAt: nowIso,
  };

  await setDoc(doc(db, 'users', normUsername), sanitizeObject(publicAccount));
  return sanitizeUserForClient(publicAccount);
}

export async function updateAccountSecure(
  targetUsername: string,
  updates: {
    displayName?: string;
    role?: UserRole;
    department?: string;
    password?: string;
    permissions?: Record<string, boolean>;
  }
): Promise<UserAccount> {
  const normTarget = targetUsername.trim().toLowerCase();
  const isProtected = normTarget === 'whlee' || normTarget === 'king' || normTarget === 'mat';
  if (isProtected && updates.role && updates.role !== 'admin') {
    throw new Error('無法變更系統預設管理員之最高權限角色！');
  }

  const userRef = doc(db, 'users', normTarget);
  let currentProfile: UserAccount | null = null;
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      currentProfile = sanitizeUserForClient(snap.data());
    }
  } catch {}

  const existingVaultOrLocal = await findCredentialAccount(normTarget);
  const serverDB = loadServerDB();
  const serverIdx = serverDB.accounts.findIndex((a) => a.username.toLowerCase() === normTarget);

  if (!currentProfile && serverIdx === -1 && !existingVaultOrLocal) {
    throw new Error('找不到此帳號');
  }

  const nextDisplayName =
    typeof updates.displayName === 'string' && updates.displayName.trim()
      ? updates.displayName.trim()
      : currentProfile?.displayName || existingVaultOrLocal?.displayName || targetUsername;
  const nextRole: UserRole =
    updates.role === 'admin' || updates.role === 'staff' || updates.role === 'user'
      ? updates.role
      : currentProfile?.role || existingVaultOrLocal?.role || 'staff';
  const nextDepartment =
    updates.department !== undefined
      ? updates.department
      : currentProfile?.department || existingVaultOrLocal?.department;
  const nextPermissions =
    updates.permissions !== undefined ? updates.permissions : currentProfile?.permissions;

  let persistedCred: StoredCredentialAccount | null = null;

  if (typeof updates.password === 'string' && updates.password.length > 0) {
    if (updates.password.length < 4) {
      throw new Error('密碼長度至少需 4 個字元');
    }
    const newHash = hashPassword(updates.password);
    persistedCred = {
      username: currentProfile?.username || existingVaultOrLocal?.username || targetUsername,
      passwordHash: newHash,
      role: nextRole,
      displayName: nextDisplayName,
      department: nextDepartment,
      createdAt: currentProfile?.createdAt || existingVaultOrLocal?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } else if (existingVaultOrLocal) {
    persistedCred = {
      ...existingVaultOrLocal,
      role: nextRole,
      displayName: nextDisplayName,
      department: nextDepartment,
      updatedAt: new Date().toISOString(),
    };
  }

  if (persistedCred) {
    if (serverIdx >= 0) {
      serverDB.accounts[serverIdx] = persistedCred;
    } else {
      serverDB.accounts.push(persistedCred);
    }
    saveServerDB(serverDB);
    await saveVaultAccountToFirestore(persistedCred);
  }

  const nextProfile: UserAccount = sanitizeUserForClient({
    ...(currentProfile || {}),
    username: currentProfile?.username || targetUsername,
    displayName: nextDisplayName,
    role: nextRole,
    department: nextDepartment,
    permissions: nextPermissions,
    createdAt: currentProfile?.createdAt || new Date().toISOString(),
  });

  await setDoc(userRef, sanitizeObject(nextProfile));
  return nextProfile;
}

export async function deleteAccountSecure(targetUsername: string): Promise<void> {
  const normTarget = targetUsername.trim().toLowerCase();
  if (normTarget === 'whlee' || normTarget === 'king' || normTarget === 'mat') {
    throw new Error('無法刪除系統預設管理員帳號');
  }

  const serverDB = loadServerDB();
  serverDB.accounts = serverDB.accounts.filter((a) => a.username.toLowerCase() !== normTarget);
  saveServerDB(serverDB);

  await deleteVaultAccountFromFirestore(normTarget);
  await deleteDoc(doc(db, 'users', normTarget));
}
