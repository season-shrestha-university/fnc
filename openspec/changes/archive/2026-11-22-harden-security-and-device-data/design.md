# Design

## Context

See `proposal.md` for motivation and scope. The current application runs on Next.js 16 App Router with `cacheComponents: true` and `partialPrefetching: true`, Supabase Auth via `@supabase/ssr` cookies, and a client-side offline check-in outbox backed by `localStorage` (`rollcall.roster.v1`, `rollcall.outbox.v1`) and Cache Storage (`rollcall-member-photos-v1`).

Key architectural constraints shaping this design:
- `src/app/(app)/layout.tsx` intentionally renders `AppShell` as a static shell so navigation chrome stays mounted across navigations without awaiting request cookies at the layout root.
- Nonce-based CSP requires dynamic rendering for every page and is incompatible with Next.js 16 `cacheComponents` / Partial Prerendering.
- All user accounts are trusted staff created by a super admin in the Supabase dashboard; there are no volunteer roles or audit trails, and member photos remain in a public-read UUID bucket to keep offline photo caching straightforward.

## Goals / Non-Goals

**Goals:**
- Eliminate stored XSS in both QR print flows via DOM-based document construction.
- Ensure optional contact PII (`email`, `phone`, `address`, `dob`) is never persisted to browser storage (`localStorage` roster or outbox) and never shipped in the check-in roster payload.
- Prevent attendance data loss on sign-out while guaranteeing complete local device cleanup on sign-out and cross-account sign-in.
- Make `/api/export/[eventId]` authenticated and server-authoritative so exported spreadsheets reflect database truth and always include full tracked contact fields.
- Enforce early unauthenticated route redirects at the proxy layer, remove unused unauthenticated legacy server actions, and ship baseline static HTTP security headers.

**Non-Goals:**
- Role-based access control, per-user RLS ownership, or audit logging.
- Converting the `member-photos` storage bucket to signed private URLs.
- Automating Supabase Auth dashboard configuration (super admin disables "Allow new users to sign up" directly in Supabase).
- Replacing `xlsx@0.18.5` (write-only usage of trusted database records).

## Decisions

### 1. Safe DOM-based QR print helper
**Choice:** Extract a shared `printMemberQr({ name, memberId, qrDataUrl })` helper (e.g. `src/components/rollcall/members/member-qr-print.ts`) used by both `member-directory.tsx` and `wizard-steps/done-step.tsx`.
- Validates that `qrDataUrl` starts with `data:image/png;base64,` (or `data:image/`) before setting `img.src`.
- Opens `window.open("", "_blank", "width=500,height=600")` and builds `<title>`, `<main>`, `<h1>`, `<img>`, and `<p>` exclusively via `document.createElement` and `textContent` (no `document.write()` or `innerHTML`).

**Alternatives considered:** HTML-escaping template strings before calling `document.write()`. Rejected because DOM construction eliminates HTML/attribute-context escaping bugs permanently and removes duplicated print code across two components.

### 2. Minimal offline roster and outbox schema
**Choice:** Introduce `CachedRosterMember = Pick<DirectoryMember, "id" | "memberId" | "name" | "pictureUrl">` in `src/components/rollcall/check-in/check-in-outbox.ts`.
- `getDashboardData` in `src/app/actions.ts` still queries full member columns to hydrate server-side `checkIns`, but projects `roster` to `CachedRosterMember[]` so unchecked-in members' PII is not serialized into the check-in page RSC payload.
- `saveCachedRoster` explicitly projects each item to `{ id, memberId, name, pictureUrl }` before writing `rollcall.roster.v1`.
- `enqueueOutboxCheckIn` creates `memberSnapshot` without `email`, `phone`, `address`, or `dob`. Once an offline check-in syncs via `checkInMember`, the server response populates the full `Member` row in React state for the active session without writing PII back to `localStorage`.

**Alternatives considered:** Keeping full `DirectoryMember` in React state and stripping only in `saveCachedRoster`. Rejected because projecting at `getDashboardData` also avoids sending contact PII for every member who never attends an event.

### 3. Shared outbox coordination, sign-out blocking, and cross-account cleanup
**Choice:** Extend `check-in-outbox.ts` as the single source of truth for device-local offline state:
- Storage keys: `rollcall.roster.v1`, `rollcall.outbox.v1`, `rollcall.activeUserId.v1`, and Cache Storage `rollcall-member-photos-v1`.
- Dispatch a lightweight `window` custom event (`rollcall:outbox-change`) on every outbox mutation and subscribe to both that event and `window` `storage` events via a helper `subscribeOutboxCount(listener)`.
- Move the sync in-flight guard to a module-level lock inside `check-in-outbox.ts` so both `CheckInView` and `AppShell` can safely trigger `flushOutbox` without duplicate requests.
- `AppShell` subscribes to `pendingOutboxCount`:
  - While `pendingOutboxCount > 0`, `Sign out` is disabled with a clear status label/hint (e.g., `"Sync N check-in(s) before signing out"`) and `signOut()` also re-checks `loadOutbox().length > 0` before calling `supabase.auth.signOut()` to guard against races.
  - When the browser is online and `pendingOutboxCount > 0` while on a non-check-in route, `AppShell` triggers a background flush so staff are never stranded unable to sign out.
  - On successful `supabase.auth.signOut()`, `AppShell` awaits `clearDeviceCaches()` (removes all three `localStorage` keys and deletes `rollcall-member-photos-v1` from `window.caches`) before navigating to `/login`.
- `reconcileCacheOwner(userId: string)`:
  - If `rollcall.activeUserId.v1` matches `userId`: keep existing caches intact.
  - If `rollcall.activeUserId.v1` is set to a different user ID: call `clearDeviceCaches()` and then record `userId`.
  - If `rollcall.activeUserId.v1` is absent (first run after deploying this change on an existing device): remove legacy `rollcall.roster.v1`, sanitize any existing `rollcall.outbox.v1` snapshots in place to strip `email`/`phone`/`address`/`dob` without dropping queued check-ins, and record `userId`.
  - Invoked immediately after `signInWithPassword` succeeds in `SignInForm` and on mount in `AppShell` via `getSupabaseBrowserClient().auth.getUser()` (keeping `AppShell` compatible with the static layout shell).

**Alternatives considered:** Passing `userId` from `src/app/(app)/layout.tsx` via server cookies. Rejected because reading `cookies()` at the layout root would opt the entire static app shell out of `cacheComponents` prerendering.

### 4. Authenticated server-backed `GET /api/export/[eventId]`
**Choice:** Replace `POST` with `GET(request, { params })` in `src/app/api/export/[eventId]/route.ts`:
- Verify session with `getSupabaseServerClient().auth.getUser()`; return `401` JSON `{ error: "Unauthorized" }` if missing.
- Validate `eventId` and query `events` (`id, name, tracked_fields`). Return `404` JSON `{ error: "Event not found" }` if absent.
- Query `check_ins` (`member_id, created_at`) for `eventId` ordered by `created_at` descending, then fetch only the checked-in `members` rows via `.in("id", memberIds)`.
- Generate the `.xlsx` buffer using `resolveExportColumns(event.tracked_fields)` and `xlsx`, returning `Cache-Control: no-store`, `Content-Type`, and `Content-Disposition`.
- Update `downloadExcel()` in `check-in-view.tsx`: if `pendingCount > 0` and online, trigger an outbox sync before issuing `GET /api/export/${encodeURIComponent(eventId)}` so freshly scanned offline check-ins are included in the downloaded file; derive the filename from `Content-Disposition` or the active event name.

**Alternatives considered:** Keeping `POST` and just adding an auth check. Rejected because trimmed offline snapshots would cause blank PII columns in exports and the server would still trust client-submitted spreadsheet data.

### 5. Proxy auth redirects and static security headers
**Choice:**
- In `src/lib/supabase/middleware.ts` (invoked by `src/proxy.ts`), capture `const { data: { user }, error } = await supabase.auth.getUser()`:
  - For API paths (`/api/...`): never redirect; return `supabaseResponse` so route handlers enforce `401`.
  - For non-`/login` paths when `!user`: redirect to `/login` (`NextResponse.redirect`) while preserving any cookies mutated on `supabaseResponse`.
  - For `/login` when `user` is present: redirect to `/`.
  - Keep `getAuthenticatedSupabase()` inside server actions and pages as defense-in-depth.
- In `next.config.ts`, define `async headers()` applying to `/(.*)`:
  - `Content-Security-Policy` without nonces (preserving `cacheComponents: true`):
    - `default-src 'self'`
    - `script-src 'self' 'unsafe-inline'` (plus `'unsafe-eval'` only in `development`)
    - `style-src 'self' 'unsafe-inline'`
    - `img-src 'self' blob: data: <supabaseOrigin>`
    - `connect-src 'self' <supabaseOrigin> <supabaseWsOrigin>`
    - `media-src 'self' blob:`
    - `font-src 'self'`
    - `object-src 'none'`
    - `base-uri 'self'`
    - `form-action 'self'`
    - `frame-ancestors 'none'`
    - `upgrade-insecure-requests` (production only so local HTTP dev / LAN IP works)
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
- Delete unused `src/lib/actions/event.ts` (and verify no dangling imports remain).

## Risks / Trade-offs

- **Static CSP retains `'unsafe-inline'` for scripts** → Required to keep Next.js 16 `cacheComponents` static shells working without per-request nonces. Mitigated by eliminating `document.write()` XSS directly, never using `dangerouslySetInnerHTML`, and still restricting external script origins, framing (`frame-ancestors 'none'`), object embeds, and `connect-src`.
- **Offline check-in rows temporarily omit optional contact fields in the attendance list** → The door confirmation sheet only displays photo, name, and member ID; full contact details populate automatically once the outbox item syncs and are always complete in server-generated Excel exports.
- **Sign-out remains disabled while offline with pending check-ins** → Intentional trade-off to guarantee zero lost attendance records on shared door phones. Mitigated by running background outbox sync automatically on reconnect across all app routes via `AppShell`.
- **Upgrading devices with pre-existing full-PII `localStorage` entries** → Handled by `reconcileCacheOwner` clearing legacy `rollcall.roster.v1` and stripping optional contact fields from any existing `rollcall.outbox.v1` snapshots on first authenticated load without dropping pending check-ins.
- **CSP origin mismatch if `NEXT_PUBLIC_SUPABASE_URL` is unset during build** → Derive the Supabase origin dynamically from `process.env.NEXT_PUBLIC_SUPABASE_URL` in `next.config.ts` with a safe `https://*.supabase.co` / `wss://*.supabase.co` fallback.

## Migration Plan

1. Deploy code changes (no database schema migrations required).
2. Existing authenticated devices automatically strip legacy cached PII on next load via `reconcileCacheOwner` without losing pending outbox check-ins.
3. Operational step (outside code): super admin verifies **Allow new users to sign up** is disabled in the Supabase Auth dashboard.
4. Rollback is a standard application revert; no database state changes are introduced.
