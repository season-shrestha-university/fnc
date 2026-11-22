# Spec Delta

## ADDED Requirements

### Requirement: Minimize personal data in offline roster and outbox storage
The system SHALL persist only minimal check-in identity fields (`id`, `memberId`, `name`, and `pictureUrl`) in the locally cached roster (`rollcall.roster.v1`) and offline outbox check-in snapshots (`rollcall.outbox.v1`), omitting optional member contact fields (`email`, `phone`, `address`, and `dob`) from browser storage.

#### Scenario: Persist minimal roster fields in local storage
- **WHEN** the check-in view caches the member roster in `localStorage` for offline QR resolution
- **THEN** each stored roster entry contains only `id`, `memberId`, `name`, and `pictureUrl` and excludes `email`, `phone`, `address`, and `dob`

#### Scenario: Persist minimal member snapshot in offline outbox
- **WHEN** a volunteer logs a check-in into the local offline outbox
- **THEN** the queued outbox entry's member snapshot excludes `email`, `phone`, `address`, and `dob` while retaining the fields needed to render the door confirmation sheet and attendance avatar (`id`, `memberId`, `name`, `initials`, `color`, `pictureUrl`, and check-in date)

## MODIFIED Requirements

### Requirement: Export logged members to Excel matching tracked fields
The system SHALL allow authenticated volunteers to download an `.xlsx` Excel spreadsheet for an event from an authenticated server endpoint (`GET /api/export/[eventId]`) that reads the event's configured `tracked_fields`, check-ins, and full member records directly from Supabase on the server, returning columns corresponding only to the event's selected `tracked_fields` plus the check-in `Date`.

#### Scenario: Download Excel spreadsheet for event
- **WHEN** an authenticated volunteer clicks "Download Excel" for an event configured to track `Name`, `Member ID`, `Email`, and `Address`
- **THEN** the server verifies the caller's session, queries the event and its checked-in members from Supabase, and downloads an `.xlsx` file whose columns are `Name`, `Member ID`, `Email`, `Address`, and `Date` for every logged member of that event, including complete contact fields for members whose check-ins were synchronized from the minimal offline outbox

#### Scenario: Reject unauthenticated export request
- **WHEN** an unauthenticated caller sends a request to `/api/export/[eventId]`
- **THEN** the endpoint responds with HTTP `401` and does not generate or return a spreadsheet

#### Scenario: Return not found for unknown event export
- **WHEN** an authenticated caller requests `/api/export/[eventId]` for an `eventId` that does not exist
- **THEN** the endpoint responds with HTTP `404`
