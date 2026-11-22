# Tasks

## 1. Eliminate QR Print-Window XSS

- [x] 1.1 Create shared DOM-based QR print helper `src/components/rollcall/members/member-qr-print.ts` that validates `data:image/` QR URLs and constructs the print window using `createElement`/`textContent` (no `document.write()` or `innerHTML`), and add unit tests in `src/components/rollcall/members/member-qr-print.test.ts` verifying HTML/script payloads in `name` and `memberId` render strictly as text nodes and invalid QR URLs are rejected (`pnpm vitest run src/components/rollcall/members/member-qr-print.test.ts`).
- [x] 1.2 Replace `document.write()` in `src/components/rollcall/members/member-directory.tsx` and `src/components/rollcall/members/wizard-steps/done-step.tsx` with `printMemberQr`, and verify member directory and wizard tests pass (`pnpm vitest run src/components/rollcall/members/member-directory.test.tsx src/components/rollcall/members/create-member-wizard-dialog.test.tsx`).

## 2. Minimize Offline PII & Add Device Cache Lifecycle

- [x] 2.1 Update `src/components/rollcall/check-in/check-in-outbox.ts` to define `CachedRosterMember` (`id`, `memberId`, `name`, `pictureUrl`), project roster entries before persisting `rollcall.roster.v1`, omit `email`/`phone`/`address`/`dob` from `enqueueOutboxCheckIn` snapshots, add module-level flush locking plus `rollcall:outbox-change` / `storage` subscription helpers, add `clearDeviceCaches()` (removing `rollcall.roster.v1`, `rollcall.outbox.v1`, `rollcall.activeUserId.v1`, and Cache Storage `rollcall-member-photos-v1`), and add `reconcileCacheOwner(userId)` (clearing caches on user mismatch and sanitizing legacy PII when no owner key exists), and update `src/components/rollcall/check-in/check-in-outbox.test.ts` to verify all behaviors (`pnpm vitest run src/components/rollcall/check-in/check-in-outbox.test.ts`).
- [x] 2.2 Project `DashboardData["roster"]` in `src/app/actions.ts` to `CachedRosterMember[]` (`id`, `memberId`, `name`, `pictureUrl`) while keeping full member fields on server-hydrated `checkIns`, and update/verify `src/app/actions.test.ts` (`pnpm vitest run src/app/actions.test.ts`).
- [x] 2.3 Update `src/components/rollcall/layout/app-shell.tsx` and `src/components/auth/sign-in-form.tsx` to: reconcile cache ownership on sign-in and mount; subscribe `AppShell` to pending outbox count; trigger background outbox flushing when online with pending items; block/disable `Sign out` with a clear pending count message while `pendingOutboxCount > 0`; and await `clearDeviceCaches()` after successful sign-out before redirecting to `/login`. Add component tests in `src/components/rollcall/layout/app-shell.test.tsx` verifying blocked sign-out with queued items, cache wiping on clean sign-out, and cross-account cache cleanup (`pnpm vitest run src/components/rollcall/layout/app-shell.test.tsx`).

## 3. Authenticated Server-Side Excel Export

- [x] 3.1 Replace `POST` with authenticated `GET` in `src/app/api/export/[eventId]/route.ts` that checks `getSupabaseServerClient().auth.getUser()` (`401` if unauthenticated), loads the event (`404` if missing), queries `check_ins` and referenced `members` rows from Supabase, generates the `.xlsx` workbook matching `tracked_fields` plus `Date`, and sets `Cache-Control: no-store`. Update `src/app/api/export/[eventId]/route.test.ts` to verify `200` column filtering with full DB contact fields, `401` unauthenticated rejection, and `404` missing event (`pnpm vitest run src/app/api/export/[eventId]/route.test.ts`).
- [x] 3.2 Update `downloadExcel()` in `src/components/rollcall/check-in/check-in-view.tsx` to flush pending outbox items when online and fetch `GET /api/export/${encodeURIComponent(eventId)}` without posting client member arrays, and update/verify `src/components/rollcall/check-in/check-in-view.test.tsx` (`pnpm vitest run src/components/rollcall/check-in/check-in-view.test.tsx`).

## 4. Proxy Auth Gating, Security Headers & Legacy Cleanup

- [x] 4.1 Delete unused legacy server action module `src/lib/actions/event.ts` (and unused `src/types/database.ts` if unreferenced) and verify TypeScript compilation and grep confirm zero remaining references (`pnpm exec tsc --noEmit`).
- [x] 4.2 Update `src/lib/supabase/middleware.ts` so `updateSupabaseSession` redirects unauthenticated non-`/login`, non-`/api/*` requests to `/login` and redirects authenticated `/login` requests to `/` while preserving Supabase cookies and leaving `/api/*` free to return `401`. Add unit tests in `src/lib/supabase/middleware.test.ts` covering protected routes, `/login`, `/api/*`, and cookie preservation (`pnpm vitest run src/lib/supabase/middleware.test.ts`).
- [x] 4.3 Add `headers()` to `next.config.ts` serving `Content-Security-Policy` (derived from `NEXT_PUBLIC_SUPABASE_URL` with `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, camera `blob:`/`data:`, and dev-only `'unsafe-eval'` / prod-only `upgrade-insecure-requests`), `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`, and verify Next.js build succeeds cleanly with `cacheComponents: true` (`pnpm build`).

## 5. End-to-End Integration Verification

- [x] 5.1 Run full unit test suite, linter, and production build (`pnpm test:ci && pnpm lint && pnpm build`) and confirm zero errors or warnings across all changed modules.
