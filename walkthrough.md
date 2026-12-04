# Security Summary

**Reviewed Files**: 11
**Issues Resolved**: 7

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Plaintext Passwords in Database | `src/lib/authServer.ts` | 51–74, 275–342 | User passwords were stored in plaintext inside the Firestore `users` collection and `db.json` (plus hardcoded fallback accounts in `src/lib/firebase.ts`). | High | Fixed | Removed all hardcoded accounts, cleaned `db.json`, added `crypto.scryptSync` + `timingSafeEqual` hashing on the server, and added automatic boot-time migration (`migrateLegacyFirestoreUsers`) that hashes legacy passwords into server storage and deletes password fields from Firestore `users`. |
| Client-Side Login Verification | `src/App.tsx` | 5857–5884 | The browser downloaded the entire `users` collection and compared plaintext passwords locally during login. | High | Fixed | Moved login authentication to `POST /api/auth/login` (`server.ts:203`, `api/index.ts:142`) with server-side `scrypt` verification, constant-time comparison, and IP+username brute-force lockout. |
| Credentials Written to Browser Storage | `src/lib/authClient.ts` | 1–24 | Authenticated `user` objects—including plaintext passwords—and tokens were persisted to `localStorage.artisan_user` and `localStorage.artisan_token`. | High | Fixed | Kept session Bearer tokens strictly in JavaScript memory (`authClient.ts`), stopped writing `artisan_user` / `artisan_token` to Web Storage, and added `clearLegacyBrowserAuthStorage()` on startup, login, and logout. |
| Forgeable Bearer Tokens | `server.ts` | 140–154 | API routes treated a raw lowercase username in the `Authorization: Bearer <username>` header as an authenticated user identity. | High | Fixed | Replaced raw-username checks with HMAC-SHA256 signed session tokens (`v1.<payload>.<sig>`, 12-hour TTL) verified by `verifySessionToken` and `resolveVerifiedUserFromToken`. |
| Unprotected Source Code & Push Endpoints | `server.ts` | 481, 532–610 | `/api/download/app-tsx` and push notification routes lacked authentication/role checks, and `api/index.ts` used wildcard CORS (`*`). | Medium | Fixed | Added `authenticateUser` and `requireAdmin` (or `CRON_SECRET` timing-safe check for scheduled morning push) across routes, and restricted CORS in `api/index.ts:65–84` to same-origin / `APP_URL`. |
| Missing Credential Write Guards in Firestore Rules | `firestore.rules` | 8–32 | Firestore rules allowed arbitrary payloads including `password` fields to be written to `/users/{userId}` and lacked a default-deny catch-all. | High | Fixed | Added default-deny rule `match /{document=**}`, ID format validation, and `hasNoCredentialFields(data)` forbidding `password`, `passwordHash`, and `passwordSalt` on `/users/{userId}` writes, then deployed the updated rules. |
| Plaintext Passwords in Backups & Directory Feeds | `src/lib/firebase.ts` | 94–124, 1085–1095, 1231 | Snapshot listeners, directory fetches, and Firestore backups forwarded raw `users` documents without stripping sensitive fields. | High | Fixed | Applied `sanitizeUserAccount()` and `sanitizeUserDirectoryEntry()` to all user listeners, fetches, writes, backups, and backup restores. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Password Hashing & Migration | `src/lib/authServer.ts` | Uses per-user random 16-byte salts with `crypto.scryptSync` and `crypto.timingSafeEqual`; never stores or returns plaintext passwords or hashes to clients. |
| Session Tokens & Memory Isolation | `src/lib/authClient.ts` | Holds signed Bearer tokens strictly in JS memory (`inMemoryAuthToken`) and clears legacy `artisan_user` / `artisan_token` / `artisan_accounts` keys from `localStorage` and `sessionStorage`. |
| First-Run Admin Bootstrapping | `src/lib/authServer.ts` | Supports `ADMIN_PASSCODE` environment secret or an atomic one-time `/api/auth/setup-admin` claim that locks permanently (`409`) once any admin credential exists. |
| Brute-Force Throttling | `server.ts`, `api/index.ts` | Limits repeated failed attempts per IP and username (5 failed attempts trigger a 10-minute lockout with 300ms minimum response floor). |
| Dependency Audit | `package.json` | Ran `bun audit` (read-only); 37 upstream transitive advisories remain in existing pre-installed packages (`xlsx`, `@grpc/grpc-js`, `vite`, `postcss`, etc.) outside this auth scope and were not modified. |

> **Configuration Note**: This project uses a Google-hosted Starter Tier Firebase database (`gen-lang-client-0803570501`) with custom username/password login rather than Firebase Auth Google Sign-In, so `firestore.rules` permits reads on non-credential application collections while strictly forbidding credential fields (`password`, `passwordHash`, `passwordSalt`) on `/users/{userId}`. For full per-collection Firestore read isolation, migrating login to Firebase Auth or a user-owned cloud project with Admin SDK is recommended.

---

## PoC Verification

### 1. Reading All User Passwords via Firestore or `localStorage.artisan_user`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Plaintext Credential Exposure in Database & Browser Storage |
| Impact | High |
| Affected File | `src/lib/authServer.ts:275`, `src/lib/firebase.ts:94`, `src/lib/authClient.ts:12` |
| Test Scenario | An employee opens DevTools Application -> Local Storage (`artisan_user`) or queries the Firestore `users` collection after login to read their own or colleagues' passwords. |

#### How It Was Fixed
Passwords are never stored in Firestore `users`, backups, or browser `localStorage`. On boot and login, `migrateLegacyFirestoreUsers()` hashes any existing plaintext passwords into server-side `scrypt` hashes and deletes `password`, `passwordHash`, and `passwordSalt` from Firestore via `deleteField()`. Frontend session state stores only sanitized user metadata in React memory and signed tokens in `inMemoryAuthToken`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Server boots (`server.ts:123`) or handles login (`src/lib/authServer.ts:477`) | `migrateLegacyFirestoreUsers()` executes |
| 2 | Any `password` in Firestore `users/{id}` is hashed via `hashPassword()` (`src/lib/authServer.ts:302`) and stored server-side; `updateDoc` runs with `deleteField()` (`src/lib/authServer.ts:316-320`) | Plaintext fields purged from Firestore |
| 3 | `clearLegacyBrowserAuthStorage()` runs on app mount and login (`src/App.tsx:5047, 5871`), and `setAuthToken()` stores the token only in JS memory (`src/lib/authClient.ts:2-6`) | `localStorage.artisan_user` remains empty |

#### Conclusion
**Fix Verified** - Neither DevTools Web Storage nor Firestore `users` documents contain plaintext passwords or password hashes.

---

### 2. Writing a Credential Field Directly to Firestore `/users/{userId}`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Schema & Field Validation in Database Rules |
| Impact | High |
| Affected File | `firestore.rules:8-32` |
| Test Scenario | A modified client sends a Firestore `setDoc` / `updateDoc` write to `/users/alice` with `{ username: "alice", role: "staff", displayName: "Alice", password: "leaked" }`. |

#### How It Was Fixed
`firestore.rules` enforces `isValidUserAccount(request.resource.data)`, which runs `hasNoCredentialFields(data)` rejecting any document containing `password`, `passwordHash`, or `passwordSalt`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Client submits write request to `/users/alice` with `password` field | Evaluated by `match /users/{userId}` (`firestore.rules:28`) |
| 2 | `allow create, update` evaluates `isValidUserAccount(request.resource.data)` (`firestore.rules:30`) | Calls `hasNoCredentialFields(data)` (`firestore.rules:8`) |
| 3 | `!('password' in data.keys())` evaluates to `false` | **Write Denied by Firestore Rules** |

#### Conclusion
**Fix Verified** - Client-side writes attempting to re-insert `password`, `passwordHash`, or `passwordSalt` into `/users` are blocked at the database rule boundary.

---

### 3. Forging Bearer Authentication Header Against Protected Admin APIs

#### Summary
| Field | Value |
|---|---|
| Issue Type | Broken Bearer Token Verification |
| Impact | High |
| Affected File | `server.ts:140-154`, `src/lib/authServer.ts:102-128` |
| Test Scenario | Attacker sends `GET /api/accounts` or `GET /api/download/app-tsx` with header `Authorization: Bearer whlee`. |

#### How It Was Fixed
`authenticateUser` passes the Bearer token to `resolveVerifiedUserFromToken()`, which verifies the `v1.<payload>.<signature>` HMAC-SHA256 signature with `crypto.timingSafeEqual()` and checks expiration before granting access.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request hits `GET /api/accounts` (`server.ts:298`) with `Authorization: Bearer whlee` | Enters `authenticateUser` (`server.ts:140`) |
| 2 | `resolveVerifiedUserFromToken('whlee')` calls `verifySessionToken('whlee')` (`src/lib/authServer.ts:102`) | Fails `!token.startsWith('v1.')` check and returns `null` |
| 3 | `authenticateUser` checks `if (!user)` (`server.ts:148`) | **HTTP 401 Unauthorized** |

#### Conclusion
**Fix Verified** - Raw usernames or unsigned tokens cannot authenticate to any protected API endpoint.

---

### 4. Brute-Force Login Guessing Against `/api/auth/login`

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Server-Side Rate Limiting & Constant-Time Password Check |
| Impact | Medium |
| Affected File | `server.ts:203-253`, `src/lib/authServer.ts:351-402` |
| Test Scenario | Automated client sends 5 consecutive incorrect `POST /api/auth/login` requests for `{ "username": "whlee", "password": "wrong" }` followed by a 6th request. |

#### How It Was Fixed
Failed attempts are tracked per client IP and normalized username in `loginAttemptsMap`. After 5 failures, `recordFailedLoginAttempt()` sets a 10-minute lockout (`429 Too Many Requests`), and password comparisons run exclusively server-side via `crypto.scryptSync` + `crypto.timingSafeEqual` with a 300ms minimum response floor.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | 5th failed request reaches `POST /api/auth/login` (`server.ts:203`) | `verifyUserCredentialsAndIssueSession` returns `null`; `recordFailedLoginAttempt` sets 10-min `lockoutUntil` (`src/lib/authServer.ts:377`) |
| 2 | 6th request arrives and hits `getLoginAttemptStatus(attemptKey)` (`server.ts:211`) | `attemptStatus.locked` is `true` |
| 3 | Route returns early (`server.ts:213`) without evaluating password hash | **HTTP 429 Too Many Requests** |

#### Conclusion
**Fix Verified** - Repeated password guessing is throttled on the server and locked for 10 minutes after 5 failed attempts.
