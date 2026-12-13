# Security Summary

**Reviewed Files**: 14 (`server.ts`, `server/store.ts`, `server/ai.ts`, `firestore.rules`, `src/lib/api.tsx`, `src/lib/firebase.ts`, `src/lib/firebaseProvider.tsx`, `src/pages/LoginPage.tsx`, `src/pages/ResetPasswordPage.tsx`, `src/pages/SetupPage.tsx`, `src/pages/AppShell.tsx`, `src/pages/UsersPage.tsx`, `src/pages/StudyQuizPage.tsx`, `package.json`)
**Issues Resolved**: 4

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unauthenticated Password Reset | `server.ts` & `src/pages/ResetPasswordPage.tsx` | 305 | `POST /api/auth/reset-password` accepted any `{ email, newPassword }` without proving account ownership, allowing anyone to overwrite another user's password. | High | Fixed | Password updates now require either a Google-verified email token matching the account email or an active signed-in session confirming the current password (or an admin session). |
| Plaintext Passwords & Weak Session Tokens | `server.ts` | 35, 64 | Account passwords were stored and compared as plaintext, and sign-in tokens combined timestamps with `Math.random()`. | High | Fixed | Added per-user salted `scrypt` password hashing with constant-time comparison (auto-upgrading seed accounts on first login) and 24-byte `crypto.randomBytes` session tokens. |
| Browser Session Token Persistence | `src/lib/api.tsx` | 12 | Active Bearer session tokens were written to `window.localStorage`, exposing them to persistent browser storage reads across tabs/sessions. | Medium | Fixed | Moved session tokens strictly into in-memory module state and enabled automatic Firebase ID token exchange on refresh for signed-in Google users. |
| Partial Exam Certificate Bypass | `server.ts` | 2461 | `POST /api/study/exam-attempts` did not filter duplicate question IDs or check full question coverage before issuing a certificate. | Medium | Fixed | Added question ID deduplication against the canonical Safinat bank and enforced answering the full exam bank at 80%+ before issuing a certificate. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & AI Proxy | `server/ai.ts` | The Gemini API key is read strictly from server environment variables (`process.env.GEMINI_API_KEY`) and never bundled into client code. |
| Cloud Database Access Control | `firestore.rules` | Default-deny rules isolate private PII under `/users/{uid}/private/info`, require verified email ownership (`request.auth.uid == userId`), validate schemas, and pass `npx eslint firestore.rules` cleanly. |
| Safe Rendering & XSS Prevention | `src/pages/*.tsx` | UI views render dynamic text via React bindings and HTML5 Canvas (`PdfCanvasViewer.tsx`) without raw HTML injection or `window.alert`/`window.open`. |
| Role & Portal Authorization | `server.ts` & `src/shared/roles.ts` | Every protected route enforces `requireAuth` and explicit permission checks (`perms.*`) for Owner, Admin, Finance, Supervisor, Operator, Media Officer, QA, Ustaz, and Student portals. |

---

## PoC Verification

### 1. Unauthenticated Password Reset Guard

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Ownership Verification on Password Reset |
| Impact | High |
| Affected File | `server.ts:305` |
| Test Scenario | `POST /api/auth/reset-password` with `{ "email": "owner@alhudagateway.et", "newPassword": "UntrustedChange123!" }` and no authorization header or Google ID token |

#### How It Was Fixed
When `newPassword` is supplied to `/api/auth/reset-password`, the server verifies either a Firebase Google ID token whose verified email matches the target account, or an active Bearer session where the signed-in user confirms `currentPassword` (or holds Admin account-creation rights). Otherwise the request is rejected with HTTP `401`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `app.post('/api/auth/reset-password', ...)` at `server.ts:305` with `{ email, newPassword }`. | Handler inspects `idToken`, `Authorization` header, and `currentPassword` |
| 2 | `verifyFirebaseIdToken` is skipped (no `idToken`), and `getToken(req)` returns `null` (`server.ts:352`). | `authorized` remains `false` |
| 3 | Guard at `server.ts:369` evaluates `if (!authorized)` and returns HTTP `401`. | **Handled Safely** — Owner password remains unchanged |

#### Conclusion
**Fix Verified** - Password modifications can no longer succeed without proving Google email ownership or presenting an authenticated session.

---

### 2. Salted Scrypt Password Hashing & CSPRNG Session Tokens

#### Summary
| Field | Value |
|---|---|
| Issue Type | Plaintext Credential Storage & Predictable Session Identifiers |
| Impact | High |
| Affected File | `server.ts:35`, `server.ts:64`, `server.ts:227` |
| Test Scenario | `POST /api/auth/login` for `owner@alhudagateway.et` (`Demo1234!`) followed by inspecting the issued Bearer token format and stored hash format |

#### How It Was Fixed
Passwords created during setup, admin user management, password resets, and first-login seed migration are hashed with `crypto.scryptSync` using a random 16-byte salt (`scrypt:<salt>:<hash>`) and verified via `crypto.timingSafeEqual`. Session tokens are generated with 24 random bytes (`48` hex characters).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Login request reaches `app.post('/api/auth/login', ...)` at `server.ts:201`. | Looks up account and calls `verifyPassword(password, account.password)` |
| 2 | `verifyPassword` performs constant-time verification and flags legacy seed hashes (`needsRehash: true`). | Server re-hashes password into `scrypt:...` format and saves |
| 3 | `createSessionToken()` generates a 48-char hex token via `crypto.randomBytes(24)` at `server.ts:64`. | **Handled Safely** — Predictable `Math.random()` tokens eliminated |

#### Conclusion
**Fix Verified** - Stored credentials are cryptographically salted and hashed, and session tokens are unpredictable.

---

### 3. In-Memory Client Session Boundary

#### Summary
| Field | Value |
|---|---|
| Issue Type | Sensitive Bearer Token Persisted in `localStorage` |
| Impact | Medium |
| Affected File | `src/lib/api.tsx:12` |
| Test Scenario | Sign in and inspect `window.localStorage` keys for stored API Bearer tokens |

#### How It Was Fixed
Removed `window.localStorage.getItem/setItem` from `getStoredToken` and `setStoredToken` in `src/lib/api.tsx`, keeping the Bearer token strictly in memory while restoring Google-authenticated users via Firebase Auth's `getIdToken()` handshake on reload.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Login calls `setStoredToken(res.token)` at `src/pages/LoginPage.tsx:56`. | Token is assigned to `memoryToken` in `src/lib/api.tsx:19` |
| 2 | Subsequent API requests call `getStoredToken()` (`src/lib/api.tsx:26`). | Reads `memoryToken` without writing `window.localStorage` |
| 3 | On page reload with an active Google session, `AppDataProvider` exchanges `firebaseUser.getIdToken()` at `/api/auth/firebase`. | **Handled Safely** — Zero persistent Bearer tokens in `localStorage` |

#### Conclusion
**Fix Verified** - Bearer tokens no longer persist in browser `localStorage`.

---

### 4. Full Exam Certificate Question-Count & Deduplication Guard

#### Summary
| Field | Value |
|---|---|
| Issue Type | Partial/Duplicate Submission Bypassing Certificate Issuance |
| Impact | Medium |
| Affected File | `server.ts:2461` |
| Test Scenario | `POST /api/study/exam-attempts` with `is_full: true` and only 1 or duplicated `qId` entries |

#### How It Was Fixed
`/api/study/exam-attempts` now filters out unknown or duplicate `qId` values before scoring and sets `qualifiesCert` only when `wantFull && total >= SAFINAT_QUESTIONS.length && scorePct >= 80`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Exam payload enters `app.post('/api/study/exam-attempts', ...)` at `server.ts:2447`. | `seenQIds` set deduplicates responses against `SAFINAT_QUESTIONS` |
| 2 | `total` counts only unique valid questions (`server.ts:2481`). | Duplicate question entries cannot inflate coverage or score |
| 3 | Certificate condition at `server.ts:2484` requires `total >= SAFINAT_QUESTIONS.length && scorePct >= 80`. | **Handled Safely** — Partial submissions have `certificate_issued_at: null` |

#### Conclusion
**Fix Verified** - Certificates are issued only when every question in the Safinat bank is answered cleanly at 80% or higher.
