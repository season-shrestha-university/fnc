# Proposal

## Why

A security review of RollCall identified concrete client-side, API, and shared-device exposure gaps: stored XSS in the QR print window can read Supabase session cookies and local storage; full member PII (email, phone, address, date of birth) persists indefinitely in `localStorage` and the browser photo cache on shared door phones even after sign-out; the Excel export endpoint accepts unauthenticated client-supplied payloads; unused legacy server actions remain publicly callable without explicit session checks; and the app lacks baseline HTTP security headers and proxy-level route protection. Addressing these now hardens the application for trusted staff operating shared smartphones at community events without adding RBAC or operational overhead.

## What Changes

- **Eliminate QR print-window XSS**: Replace raw `document.write()` HTML string interpolation in the member directory and create-member completion print flows with safe DOM construction (`textContent` / attribute assignment) so member names and IDs can never execute as HTML or script on the app origin.
- **Minimize PII stored on check-in devices**: Restrict the locally cached roster (`rollcall.roster.v1`) and offline outbox check-in snapshots (`rollcall.outbox.v1`) to `id`, `memberId`, `name`, and `pictureUrl`, omitting `email`, `phone`, `address`, and `dob` from browser storage.
- **Protect attendance and wipe device data on sign-out and account switch**:
  - Block sign-out while the offline outbox contains unsynced check-ins or deletes, informing the volunteer how many items are still waiting to sync so attendance records are never lost.
  - Once the outbox is empty and sign-out succeeds, clear `rollcall.roster.v1`, `rollcall.outbox.v1`, the cached user marker, and the `rollcall-member-photos-v1` Cache Storage bucket.
  - Record the active signed-in user ID locally and clear leftover device caches whenever a different staff account signs in (covering expired sessions that bypassed sign-out).
- **BREAKING — Move Excel export to an authenticated server-backed endpoint**: Convert `/api/export/[eventId]` from an unauthenticated `POST` accepting client-provided member arrays into an authenticated `GET` handler that verifies the Supabase session (`401` if unauthenticated, `404` if the event does not exist) and queries the event's `tracked_fields`, check-ins, and full member contact fields directly from Supabase on the server. Update the check-in view to download from this endpoint (ensuring offline-checked-in members still export complete contact fields once synced).
- **Remove dead legacy server actions**: Delete unused `src/lib/actions/event.ts` so its `"use server"` exports are no longer reachable endpoints.
- **Add defense-in-depth headers and proxy auth redirects**:
  - Configure baseline HTTP security headers (`Content-Security-Policy` with `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`) in `next.config.ts` without nonces so `cacheComponents` stays intact.
  - Redirect unauthenticated page requests to `/login` in `src/proxy.ts` while leaving `/login` accessible and returning `401` on protected API routes rather than HTML redirects.

## Capabilities

### New Capabilities

- `session-and-application-security`: Governs proxy-level route authentication gating, safe shared-device sign-out and cross-account cache cleanup, baseline HTTP security headers, and elimination of unauthenticated legacy server endpoints.

### Modified Capabilities

- `event-attendance-tracking`: Restricts client-side cached roster and outbox snapshots to non-PII check-in fields (`id`, `memberId`, `name`, `pictureUrl`) and requires the Excel attendance export endpoint to authenticate the caller and source event/member data from the server database.
- `member-directory`: Requires member QR printing to render member names and IDs safely without interpreting them as HTML or executable script.

## Impact

- **Client components & storage**: `src/components/rollcall/members/member-directory.tsx`, `src/components/rollcall/members/wizard-steps/done-step.tsx`, `src/components/rollcall/check-in/check-in-outbox.ts`, `src/components/rollcall/check-in/check-in-view.tsx`, `src/components/rollcall/layout/app-shell.tsx`, `src/components/auth/sign-in-form.tsx`.
- **API & server actions**: `src/app/api/export/[eventId]/route.ts` (and its test), `src/app/actions.ts` (roster projection if narrowed), deletion of `src/lib/actions/event.ts`.
- **Routing & config**: `src/proxy.ts`, `src/lib/supabase/middleware.ts`, `next.config.ts`.
- **Out of scope / accepted risks**: Role-based access control and audit trails (all accounts are trusted staff provisioned by a super admin), making the `member-photos` storage bucket private (adult members only; preserves simple offline photo caching), and toggling Supabase's "Allow new users to sign up" dashboard setting (handled operationally outside code).
