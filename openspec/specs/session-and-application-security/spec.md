# session-and-application-security Specification

## Purpose

Defines application-level session gating, shared-device data hygiene across sign-out and account transitions, baseline HTTP security headers, and authenticated server-action boundaries for RollCall.

## Requirements

### Requirement: Redirect unauthenticated page requests at the proxy boundary
The system SHALL evaluate session state at the request proxy boundary and redirect unauthenticated requests for protected application pages to `/login`, while allowing `/login` and static assets to load and allowing API routes to enforce their own HTTP status responses without HTML redirects.

#### Scenario: Unauthenticated visitor requests a protected page
- **WHEN** an unauthenticated request targets `/`, `/dashboard`, `/events`, `/events/<id>`, `/events/<id>/check-in`, or `/members`
- **THEN** the proxy responds with a redirect to `/login` without rendering protected application routes

#### Scenario: Unauthenticated visitor requests the login page
- **WHEN** an unauthenticated request targets `/login`
- **THEN** the proxy allows the request to proceed to the sign-in screen without redirect loops

#### Scenario: Unauthenticated request targets an API route
- **WHEN** an unauthenticated request targets `/api/*`
- **THEN** the proxy does not issue an HTML redirect to `/login` and allows the route handler to return an appropriate JSON error status such as `401`

### Requirement: Block sign-out while offline check-in operations are queued
The system SHALL prevent a volunteer from signing out while one or more unsynced check-in or delete operations remain in the local offline outbox, informing the volunteer that items are still waiting to sync so attendance data is not discarded.

#### Scenario: Volunteer attempts sign-out with pending outbox items
- **WHEN** one or more items are queued in the local outbox and the volunteer views or activates `Sign out`
- **THEN** the system blocks sign-out, preserves the active session and all queued outbox items, and communicates how many check-in items are still waiting to sync

#### Scenario: Outbox drains to zero before sign-out
- **WHEN** all queued outbox items finish syncing so zero pending items remain
- **THEN** the `Sign out` action becomes available and proceeds normally when activated

### Requirement: Clear local device caches on sign-out
The system SHALL remove all locally persisted member roster data, offline outbox data, active-user markers, and cached member photos from the browser when a volunteer signs out successfully.

#### Scenario: Successful sign-out wipes device storage
- **WHEN** the local outbox is empty and a volunteer completes `Sign out`
- **THEN** the system terminates the Supabase session, deletes the locally cached roster, outbox, and active-user marker from `localStorage`, deletes the `rollcall-member-photos-v1` Cache Storage entry if present, and navigates to `/login`

#### Scenario: Sign-out fails with an error
- **WHEN** the Supabase sign-out request returns an error
- **THEN** the system displays an error toast and keeps the volunteer in the application without navigating to `/login`

### Requirement: Isolate cached device data across staff accounts
The system SHALL track the authenticated user ID associated with local offline caches and clear leftover roster, outbox, and photo caches whenever a different staff account authenticates on the same device.

#### Scenario: Different staff member signs in after an expired session
- **WHEN** user A leaves cached roster, outbox, or photo data on a device (for example after session expiry without signing out) and user B signs in on that device
- **THEN** the system detects the user mismatch, clears user A's cached roster, outbox, and cached member photos, and records user B as the active cache owner

#### Scenario: Same staff member signs back in after session expiry
- **WHEN** user A's session expires while offline check-ins remain in the local outbox and user A signs back in on the same device
- **THEN** the system preserves user A's queued outbox items so they can synchronize to the server

### Requirement: Serve baseline HTTP security headers
The system SHALL attach baseline HTTP security headers to application responses, including a `Content-Security-Policy` with `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin`, without breaking Supabase requests, camera streams, or QR image rendering.

#### Scenario: Application page response includes security headers
- **WHEN** a browser requests any application route
- **THEN** the HTTP response includes `Content-Security-Policy` containing `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, and `form-action 'self'`, alongside `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`

#### Scenario: CSP allows required application features
- **WHEN** an authenticated volunteer loads member photos from Supabase Storage, captures camera frames (`blob:`/`data:`), renders QR data URLs, and communicates with Supabase Auth and PostgREST
- **THEN** the configured `Content-Security-Policy` permits those origins and schemes without blocking legitimate application behavior

### Requirement: Require authentication on all event server actions
The system SHALL expose only authenticated server actions for reading, creating, updating, or deleting events and SHALL NOT retain unused unauthenticated legacy event server actions.

#### Scenario: Legacy unauthenticated event action module is absent
- **WHEN** the application is built and inspected
- **THEN** the unused `src/lib/actions/event.ts` server-action module no longer exists and all event CRUD operations pass exclusively through authenticated server actions
