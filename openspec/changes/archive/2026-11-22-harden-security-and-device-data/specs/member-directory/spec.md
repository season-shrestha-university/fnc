# Spec Delta

## MODIFIED Requirements

### Requirement: Generate, download, and print member QR code
The system SHALL generate a unique QR code encoding the member's `member_id` and allow volunteers to view, download as PNG, or print the QR code, constructing the print document safely without raw HTML string interpolation so member names or IDs can never execute as HTML or script.

#### Scenario: View and download member QR
- **WHEN** a volunteer selects "Generate QR" for a member and clicks "Download"
- **THEN** the system renders a QR code encoding `member_id` and downloads a PNG file named `<member_id>-qr.png`

#### Scenario: Print member QR safely escapes special characters
- **WHEN** a volunteer prints a QR code (from the member directory or the create-member completion screen) for a member whose `name` or `member_id` contains HTML or script characters such as `<img src=x onerror=...>` or `<script>`
- **THEN** the print window renders the member's name and ID strictly as literal text nodes alongside the validated QR `data:image/` image and executes no injected HTML or script
