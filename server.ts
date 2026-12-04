import express from 'express';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import { createFirebaseBackup, cleanupOldBackups, db, sanitizeObject } from './src/lib/firebase';
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import {
  getVapidPublicKey,
  savePushSubscription,
  deletePushSubscription,
  sendMorningPushToAllSubscribers,
  startPushScheduler
} from './src/lib/pushService';
import {
  claimInitialAdmin,
  clearFailedLoginAttempts,
  createAccountSecure,
  deleteAccountSecure,
  findCredentialAccount,
  getAuthSetupStatus,
  getLoginAttemptStatus,
  hashPassword,
  listAccountsSanitized,
  loadServerDB,
  migrateLegacyFirestoreUsers,
  recordFailedLoginAttempt,
  rekeyAllVaultAccountsToPrimaryKey,
  resolveVerifiedUserFromToken,
  sanitizeUserForClient,
  sanitizeUserForDirectory,
  saveServerDB,
  updateAccountSecure,
  verifyPassword,
  verifyUserCredentialsAndIssueSession,
} from './src/lib/authServer';
import { UserAccount } from './src/types';

// --- AUTOMATED FIREBASE BACKUP SCHEDULER (00:00 Daily 31d & 1st of Month Permanent Archive) ---
async function runAutomatedBackupCheck() {
  try {
    const statusRef = doc(db, 'shared_data', 'backup_status');
    const docSnap = await getDoc(statusRef);
    const now = new Date();

    const formatter = new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Hong_Kong',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });

    const parts = formatter.formatToParts(now);
    const getPart = (type: string) => parts.find(p => p.type === type)?.value || '';
    const todayStr = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
    const dayOfMonth = getPart('day');
    const isFirstDayOfMonth = dayOfMonth === '01';

    let lastBackupDateStr = '';
    if (docSnap.exists()) {
      lastBackupDateStr = docSnap.data().lastBackupDate || '';
    }

    if (lastBackupDateStr !== todayStr) {
      console.log(`[Auto Backup] Starting backup check. Last backup: "${lastBackupDateStr}", Today: "${todayStr}", IsMonthly1st: ${isFirstDayOfMonth}`);

      let backupResult;
      if (isFirstDayOfMonth) {
        backupResult = await createFirebaseBackup('System (Monthly Archive)', {
          isMonthlyArchive: true,
          backupType: 'monthly_archive'
        });
        console.log(`[Auto Backup] Permanent Monthly Archive created: ${backupResult.filename}`);
      } else {
        backupResult = await createFirebaseBackup('System (Daily 31d)', {
          isMonthlyArchive: false,
          backupType: 'daily_31d'
        });
        console.log(`[Auto Backup] Daily 31-day backup created: ${backupResult.filename}`);
      }

      const deletedCount = await cleanupOldBackups();

      await setDoc(statusRef, {
        lastBackupDate: todayStr,
        lastBackupAt: Date.now(),
        lastBackupFilename: backupResult.filename,
        lastBackupIsMonthly: isFirstDayOfMonth,
        latestMonthlyArchiveDate: isFirstDayOfMonth ? todayStr : (docSnap.data()?.latestMonthlyArchiveDate || '')
      }, { merge: true });

      console.log(`[Auto Backup] Completed successfully. Cleared ${deletedCount} expired rolling backups.`);
    }
  } catch (error) {
    console.error('[Auto Backup] Failed to execute automated backup:', error);
  }
}

function startBackupScheduler() {
  console.log('[Auto Backup] Daily scheduler started. Checking daily backup status...');
  runAutomatedBackupCheck();

  setInterval(() => {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Hong_Kong',
      hour: '2-digit',
      hour12: false
    });
    const parts = formatter.formatToParts(now);
    const hour = parseInt(parts.find(p => p.type === 'hour')?.value || '12', 10);

    if (hour === 0) {
      runAutomatedBackupCheck();
    }
  }, 30 * 60 * 1000);
}

// Start schedulers & run one-time legacy password migration / key-rotation on non-serverless boot
if (!process.env.VERCEL) {
  migrateLegacyFirestoreUsers().catch(err => console.warn('[Auth Migration] Boot check warning:', err));
  if ((process.env.SESSION_SECRET || '').trim()) {
    rekeyAllVaultAccountsToPrimaryKey()
      .then((res) => {
        if (res.rekeyedCount > 0) {
          console.log(`[Auth Vault] ✅ Automatically re-encrypted ${res.rekeyedCount} account(s) with primary SESSION_SECRET.`);
        }
      })
      .catch(err => console.warn('[Auth Vault] Boot rekey warning:', err));
  }
  startBackupScheduler();
  startPushScheduler();
}

const PORT = 3000;
const app = express();
app.use(express.json({ limit: '10mb' }));

// Initialize sanitized server DB
loadServerDB();

function getClientIp(req: express.Request): string {
  return (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
}

// Helper middleware to verify HMAC-signed Bearer Session Token
const authenticateUser = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: '未登入或無權存取，請先登入。' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  const user = await resolveVerifiedUserFromToken(token);
  if (!user) {
    return res.status(401).json({ success: false, message: '登入憑證無效、已過期或帳戶已不存在，請重新登入。' });
  }

  (req as any).user = user;
  next();
};

const requireAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const user = (req as any).user as UserAccount | undefined;
  if (!user || user.role !== 'admin') {
    return res.status(403).json({ success: false, message: '無管理員權限' });
  }
  next();
};

const isProtectedAdminUsername = (username: string): boolean => {
  const norm = username.trim().toLowerCase();
  return norm === 'whlee' || norm === 'king' || norm === 'mat';
};

// --- AUTH ENDPOINTS ---

// 1a. Check if first-run admin setup is required
app.get('/api/auth/setup-status', async (_req, res) => {
  try {
    const status = await getAuthSetupStatus();
    res.json({ success: true, ...status });
  } catch (err: any) {
    res.status(500).json({ success: false, needsAdminSetup: false, message: err?.message || '檢查系統狀態失敗' });
  }
});

// 1b. One-time initial admin claim/setup route (locked automatically once an admin credential exists)
app.post('/api/auth/setup-admin', async (req, res) => {
  try {
    const { username, password, displayName } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ success: false, message: '請提供有效的管理員帳號與密碼' });
    }
    const result = await claimInitialAdmin(username, password, typeof displayName === 'string' ? displayName : undefined);
    res.json({
      success: true,
      token: result.token,
      user: result.user,
      message: '管理員帳號初始化完成，已安全雜湊儲存密碼。'
    });
  } catch (err: any) {
    const msg = err?.message || '管理員初始化失敗';
    const statusCode =
      msg.includes('已完成初始化')
        ? 409
        : msg.includes('加密金鑰') || msg.includes('環境變數')
          ? 503
          : 400;
    res.status(statusCode).json({ success: false, message: msg });
  }
});

// 1c. Server-side Login (scrypt + timingSafeEqual + HMAC-SHA256 Bearer token)
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    return res.status(400).json({ success: false, message: '請輸入帳號與密碼' });
  }

  const normUsername = username.trim().toLowerCase();
  const attemptKey = `${getClientIp(req)}::${normUsername}`;
  const attemptStatus = getLoginAttemptStatus(attemptKey);
  if (attemptStatus.locked) {
    return res.status(429).json({
      success: false,
      locked: true,
      remainingSeconds: attemptStatus.remainingSeconds,
      failedAttempts: attemptStatus.failedAttempts,
      message: `帳號已暫時鎖定，請於 ${attemptStatus.remainingSeconds} 秒後再試。`
    });
  }

  const startedAt = Date.now();
  try {
    const result = await verifyUserCredentialsAndIssueSession(normUsername, password);
    const elapsed = Date.now() - startedAt;
    if (elapsed < 300) {
      await new Promise((r) => setTimeout(r, 300 - elapsed));
    }

    if (result.status === 'missing_server_secret') {
      return res.status(503).json({
        success: false,
        code: 'MISSING_SERVER_SECRET',
        message: '伺服器尚未設定驗證金鑰環境變數（請於 Vercel Environment Variables 設定 SESSION_SECRET，或與原環境相同的 ADMIN_PASSCODE 與 CRON_SECRET 後重新部署）。'
      });
    }

    if (result.status === 'vault_key_mismatch') {
      return res.status(503).json({
        success: false,
        code: 'VAULT_KEY_MISMATCH',
        message: '雲端憑證保險庫金鑰與目前伺服器環境變數不一致！請確認 Vercel 已設定與原環境完全相同的 SESSION_SECRET / ADMIN_PASSCODE / CRON_SECRET 並重新部署。'
      });
    }

    if (result.status !== 'ok') {
      const failState = recordFailedLoginAttempt(attemptKey);
      return res.status(failState.locked ? 429 : 401).json({
        success: false,
        locked: failState.locked,
        remainingSeconds: failState.remainingSeconds,
        failedAttempts: failState.failedAttempts,
        message: failState.locked
          ? '密碼錯誤次數過多，已鎖定登入 10 分鐘。'
          : '帳號或密碼不正確'
      });
    }

    clearFailedLoginAttempts(attemptKey);
    res.json({
      success: true,
      token: result.token,
      user: result.user
    });
  } catch (err: any) {
    console.error('[Auth] Login error:', err);
    res.status(500).json({ success: false, message: '登入驗證時發生伺服器錯誤' });
  }
});

// 1d. Verify active session & fetch sanitized current user profile
app.get('/api/auth/me', authenticateUser, (req, res) => {
  const user = sanitizeUserForClient((req as any).user);
  res.json({ success: true, user });
});

// 1e. Safe employee directory for authenticated users (no passwords, no permissions)
app.get('/api/users/directory', authenticateUser, async (_req, res) => {
  try {
    const accounts = await listAccountsSanitized();
    res.json({
      success: true,
      users: accounts.map(sanitizeUserForDirectory)
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || '讀取用戶名單失敗' });
  }
});

// 1f. Update authenticated user's own non-privileged UI profile preferences
app.put('/api/users/me/profile', authenticateUser, async (req, res) => {
  try {
    const user = (req as any).user as UserAccount;
    const incomingProfile = req.body?.profile;
    if (!incomingProfile || typeof incomingProfile !== 'object' || Array.isArray(incomingProfile)) {
      return res.status(400).json({ success: false, message: '無效的個人設定格式' });
    }

    const normUsername = user.username.trim().toLowerCase();
    const mergedProfile = sanitizeObject({
      ...(user.profile || {}),
      ...incomingProfile,
    });

    await updateDoc(doc(db, 'users', normUsername), { profile: mergedProfile });
    const updatedUser = sanitizeUserForClient({ ...user, profile: mergedProfile });
    res.json({ success: true, user: updatedUser });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || '更新個人設定失敗' });
  }
});

// 2. Account Management (Admin only - NEVER exposes passwords or password hashes)
app.get('/api/accounts', authenticateUser, requireAdmin, async (_req, res) => {
  try {
    const accounts = await listAccountsSanitized();
    res.json({ success: true, accounts });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || '讀取帳戶列表失敗' });
  }
});

app.post('/api/accounts', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const { username, password, role, displayName, department } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({ success: false, message: '缺少必要欄位' });
    }

    const account = await createAccountSecure({
      username,
      password,
      role: role === 'admin' ? 'admin' : 'staff',
      displayName: typeof displayName === 'string' ? displayName : undefined,
      department: typeof department === 'string' ? department : undefined,
    });

    res.json({ success: true, account, message: '帳號建立成功' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || '建立帳號失敗' });
  }
});

app.put('/api/accounts/:username', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const targetUsername = req.params.username;
    const actor = (req as any).user as UserAccount;
    const { password, role, displayName, department, permissions } = req.body || {};

    if (
      targetUsername.trim().toLowerCase() === actor.username.trim().toLowerCase() &&
      role !== undefined &&
      role !== 'admin'
    ) {
      return res.status(400).json({ success: false, message: '您不能將自己的管理員角色降級為員工！' });
    }

    const updated = await updateAccountSecure(targetUsername, {
      password: typeof password === 'string' && password.length > 0 ? password : undefined,
      role: role === 'admin' || role === 'staff' ? role : undefined,
      displayName: typeof displayName === 'string' ? displayName : undefined,
      department: typeof department === 'string' ? department : undefined,
      permissions: permissions && typeof permissions === 'object' && !Array.isArray(permissions) ? permissions : undefined,
    });

    res.json({ success: true, account: updated, message: '帳號更新成功' });
  } catch (err: any) {
    const msg = err?.message || '更新帳號失敗';
    res.status(msg.includes('找不到') ? 404 : 400).json({ success: false, message: msg });
  }
});

app.post('/api/accounts/:username/password', authenticateUser, async (req, res) => {
  try {
    const actor = (req as any).user as UserAccount;
    const targetUsername = req.params.username;
    const { currentPassword, newPassword } = req.body || {};

    const isSelf = actor.username.trim().toLowerCase() === targetUsername.trim().toLowerCase();
    const isAdmin = actor.role === 'admin';
    if (!isAdmin && !isSelf) {
      return res.status(403).json({ success: false, message: '無權修改他人密碼' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 4) {
      return res.status(400).json({ success: false, message: '新密碼長度至少需 4 個字元' });
    }

    if (!isAdmin) {
      if (typeof currentPassword !== 'string' || !currentPassword) {
        return res.status(400).json({ success: false, message: '請輸入目前密碼' });
      }
      const acc = await findCredentialAccount(targetUsername);
      if (!acc || !verifyPassword(currentPassword, acc.passwordHash)) {
        return res.status(401).json({ success: false, message: '目前密碼不正確' });
      }
    }

    await updateAccountSecure(targetUsername, { password: newPassword });
    res.json({ success: true, message: '密碼已安全更新' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || '更新密碼失敗' });
  }
});

app.put('/api/accounts/:username/permissions', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const targetUsername = req.params.username;
    if (isProtectedAdminUsername(targetUsername)) {
      return res.status(400).json({ success: false, message: '超級管理員權限不可被更改' });
    }
    const permissions = req.body?.permissions;
    if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
      return res.status(400).json({ success: false, message: '無效的權限格式' });
    }
    const updated = await updateAccountSecure(targetUsername, { permissions });
    res.json({ success: true, account: updated });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || '更新權限失敗' });
  }
});

app.post('/api/accounts/batch-permissions', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const updates = req.body?.updates;
    if (!Array.isArray(updates)) {
      return res.status(400).json({ success: false, message: '無效的批量權限資料' });
    }
    for (const item of updates) {
      if (!item || typeof item.username !== 'string' || isProtectedAdminUsername(item.username)) continue;
      if (!item.permissions || typeof item.permissions !== 'object') continue;
      await updateAccountSecure(item.username, { permissions: item.permissions });
    }
    res.json({ success: true, message: '批量權限更新完成' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || '批量更新權限失敗' });
  }
});

app.post('/api/accounts/rekey-vault', authenticateUser, requireAdmin, async (_req, res) => {
  try {
    const result = await rekeyAllVaultAccountsToPrimaryKey();
    res.json({
      success: true,
      ...result,
      message: result.hasSessionSecret
        ? `已完成憑證金鑰同步檢查：共 ${result.totalUsers} 個帳號（已重新加密 ${result.rekeyedCount}、已對齊 ${result.alreadyPrimaryCount}、無法解密 ${result.unreadableCount}）。`
        : '目前環境尚未設定 SESSION_SECRET；建議於 AI Studio Secrets 與 Vercel Environment Variables 設定同一組 SESSION_SECRET 後再執行同步。'
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || '同步憑證金鑰失敗' });
  }
});

app.delete('/api/accounts/:username', authenticateUser, requireAdmin, async (req, res) => {
  try {
    await deleteAccountSecure(req.params.username);
    res.json({ success: true, message: '帳號刪除成功' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err?.message || '刪除帳號失敗' });
  }
});

// 3. Centralized Shared Data Syncing & Retrieval (quotes, categories, library, settings)
app.get('/api/data', authenticateUser, (req, res) => {
  const user = (req as any).user as UserAccount;
  const dbData = loadServerDB();

  let responseQuotes = [];
  if (user.role === 'admin') {
    responseQuotes = dbData.quotes;
  } else {
    responseQuotes = dbData.quotes.filter((q: any) => q.assignedTo === user.username);
  }

  res.json({
    success: true,
    quotes: responseQuotes,
    categories: dbData.categories,
    library: dbData.library,
    settings: dbData.settings
  });
});

app.post('/api/data', authenticateUser, (req, res) => {
  const user = (req as any).user as UserAccount;
  const { quotes, categories, library, settings } = req.body || {};
  const dbData = loadServerDB();

  if (categories) dbData.categories = categories;
  if (library) dbData.library = library;
  if (settings) dbData.settings = settings;

  if (quotes) {
    if (user.role === 'admin') {
      dbData.quotes = quotes;
    } else {
      const otherUsersQuotes = dbData.quotes.filter((q: any) => q.assignedTo !== user.username);
      const sanitizedIncomingQuotes = quotes.map((q: any) => ({
        ...q,
        assignedTo: user.username
      }));
      dbData.quotes = [...otherUsersQuotes, ...sanitizedIncomingQuotes];
    }
  }

  saveServerDB(dbData);
  res.json({ success: true, message: '所有變更已成功同步到伺服器' });
});

// 5. Endpoint for downloading App.tsx source code (Admin only)
app.get('/api/download/app-tsx', authenticateUser, requireAdmin, (_req, res) => {
  try {
    const filePath = path.join(process.cwd(), 'src', 'App.tsx');
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="App.tsx"');
      return res.sendFile(filePath);
    }
    return res.status(404).json({ success: false, message: 'App.tsx 檔案不存在' });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err.message || '伺服器讀取 App.tsx 失敗' });
  }
});

// 4. Dedicated endpoint for quick assignment update by Admin
app.post('/api/quotes/assign', authenticateUser, requireAdmin, async (req, res) => {
  const { quoteId, assignedTo } = req.body || {};
  if (!quoteId) {
    return res.status(400).json({ success: false, message: '缺少報價單編號' });
  }

  const dbData = loadServerDB();
  const index = dbData.quotes.findIndex((q: any) => q.id === quoteId);
  if (index === -1) {
    return res.status(404).json({ success: false, message: '找不到報價單' });
  }

  if (assignedTo) {
    const accounts = await listAccountsSanitized();
    const userExists = accounts.some(a => a.username.toLowerCase() === String(assignedTo).trim().toLowerCase());
    if (!userExists) {
      return res.status(400).json({ success: false, message: `使用者 ${assignedTo} 不存在` });
    }
  }

  dbData.quotes[index].assignedTo = assignedTo || '';
  saveServerDB(dbData);

  res.json({ success: true, message: '指派成功', quotes: dbData.quotes });
});

// --- CLOUD WEB PUSH & FCM ENDPOINTS ---
app.get('/api/push/vapid-public-key', (_req, res) => {
  try {
    const publicKey = getVapidPublicKey();
    res.json({ success: true, publicKey });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || '獲取公鑰失敗' });
  }
});

app.post('/api/push/subscribe', authenticateUser, async (req, res) => {
  try {
    const actor = (req as any).user as UserAccount;
    const { subscription, scope, deviceType, isStandalone } = req.body || {};
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ success: false, message: '缺少推播端點或金鑰資訊' });
    }

    const saved = await savePushSubscription({
      subscription,
      username: actor.username,
      userLabel: actor.displayName || actor.username,
      scope: actor.role === 'admin' && scope === 'all' ? 'all' : 'own',
      deviceType,
      isStandalone
    });

    res.json({ success: true, message: '推播設備已成功註冊至雲端', subscription: saved });
  } catch (err: any) {
    console.error('[Push API] Subscribe error:', err);
    res.status(500).json({ success: false, message: err?.message || '註冊推播失敗' });
  }
});

app.post('/api/push/unsubscribe', authenticateUser, async (req, res) => {
  try {
    const { endpoint } = req.body || {};
    if (!endpoint) {
      return res.status(400).json({ success: false, message: '缺少端點' });
    }
    await deletePushSubscription(endpoint);
    res.json({ success: true, message: '推播設備已解除註冊' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || '解除推播失敗' });
  }
});

app.post('/api/push/test', authenticateUser, requireAdmin, async (req, res) => {
  try {
    const { date } = req.body || {};
    const result = await sendMorningPushToAllSubscribers(date);
    res.json({
      success: true,
      message: `🚀 雲端推播已發送！共送達 ${result.sentCount} 台已註冊設備 (失敗: ${result.failCount}, 過期清除: ${result.expiredCount})`,
      result
    });
  } catch (err: any) {
    console.error('[Push API] Test push error:', err);
    res.status(500).json({ success: false, message: err?.message || '發送測試推播失敗' });
  }
});

app.post('/api/push/trigger-morning', async (req, res) => {
  try {
    const cronSecret = (process.env.CRON_SECRET || '').trim();
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length).trim() : '';

    let authorized = false;
    if (cronSecret && bearer.length === cronSecret.length && crypto.timingSafeEqual(Buffer.from(bearer), Buffer.from(cronSecret))) {
      authorized = true;
    } else if (bearer) {
      const user = await resolveVerifiedUserFromToken(bearer);
      if (user && user.role === 'admin') {
        authorized = true;
      }
    }

    if (!authorized) {
      return res.status(401).json({ success: false, message: '未授權觸發晨間推播' });
    }

    const { date } = req.body || {};
    const result = await sendMorningPushToAllSubscribers(date);
    res.json({ success: true, result });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || '觸發晨間推播失敗' });
  }
});

// Static routes for Tools
app.use('/Tools', express.static(path.resolve(process.cwd(), 'Tools')));
app.use('/tools', express.static(path.resolve(process.cwd(), 'Tools')));

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Express full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
