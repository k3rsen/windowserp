# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Existing site: static HTML/CSS/JS with a Node.js 24 built-in HTTP server and SQLite. The redesign must preserve the current server, admin, API, database, and lead-submission behavior.

## Users

The primary visitor is choosing windows, doors, or glazing for a home or building and wants either a cost estimate from supplied dimensions or to request a measurement visit. Visitors may also be exploring aluminum or non-standard glazing before they know exact measurements.

The secondary user is the company owner or staff member maintaining the public content, contacts, service areas, and incoming leads through the protected admin.

No demographic profile is confirmed.

## Product Purpose

Help visitors understand the available PVC and aluminum glazing work, then start a quote or measurement request through the existing lead form. Success is a clearly understood service choice and a safely saved lead.

## Positioning

No differentiating market position has been confirmed. The site supports two known starting points: visitors can provide dimensions or request a measurement visit. Do not turn either into an unsupported superiority claim.

## Operating Context

Visitors may arrive on desktop or mobile while planning a window replacement, a new construction, or a complex glazing project. They may have dimensions, an image/sketch, or neither. They need a clear route to a quote and an honest way to check measurement coverage.

## Capabilities and Constraints

- The public site currently presents PVC windows and doors, aluminum constructions, complex glazing, and made-to-measure work.
- The quote form supports the “У меня есть размеры” and “Нужен замер” scenarios; file uploads are optional.
- Leads are stored in SQLite and managed in the admin. The admin also groups clients by normalized phone number and exports all requests plus the client list in a two-sheet XLSX workbook.
- Service areas are managed in the admin with editable map center coordinates and a per-city radius. The public page shows the selected city's approximate circle on an OpenStreetMap-backed map; the initial Tula–Serpukhov–Chekhov corridor values are provisional and must be confirmed before being presented as guaranteed coverage.
- A configurable PVC-window calculator estimates price from dimensions, profile price per square metre, editable profile/window/glazing/house coefficients, selected add-on prices, and one-time service prices. It starts with approximate rates that administrators can edit; replace them with confirmed prices before using estimates with customers.
- New lead submissions can trigger a generic Telegram notification without customer details. Complete SQLite backups are stored locally on a three-hour schedule with configurable retention; customer records and site settings are not sent to Telegram. Uploaded files live outside SQLite in `data/uploads` and require a separate backup for a full restore.
- The existing form/API, admin, auth, database, and protected attachment access must remain intact.
- Contact channels are not yet configured. Initial service-area names and radii were requested as approximate values; exact coverage still needs confirmation with the company.
- Submission remains disabled until a real personal-data policy URL is configured.
- The admin has service and service-area records, but public services are currently static and do not yet render from CMS data.
- Prices, warranties, delivery times, testimonials, completed-work photos, and additional claims are not confirmed.

## Brand Commitments

- No company name, logo, or established visual identity has been confirmed.
- The client brief confirms the H1 “Окна, двери и остекление любой сложности из ПВХ и алюминия”, the supporting copy about made-to-measure manufacturing, installation, and 8 years of experience, and the requested warm, light, teal, sunny-yellow, soft-blue, and beige palette.
- The supplied image `Солнечное окно с видом на город.png` is approved by the user for the hero. It is not evidence that the pictured installation was completed by the company.

## Evidence on Hand

- Client-provided copy and feature requirements in the current redesign brief and project handoffs.
- Approved hero image at `Солнечное окно с видом на город.png` (2067 × 761 px).
- Verified phone supplied by the user: 8 (985) 729-67-21. No other contact details, prices, or service areas are confirmed.
- No verified project/gallery photos, testimonials, customer logos, or business address. Do not fabricate them.

## Product Principles

1. Make the service choice and quote action easy to find.
2. Support both supplied dimensions and a measurement request.
3. Keep uploads optional and preserve the existing safe form flow.
4. Use only confirmed business facts; distinguish image placeholders from real completed work.
5. Preserve the existing backend, admin, SEO data, and routes unless a change is required for the public redesign.
6. Make service coverage visibly approximate and keep the exact center and radius editable in the admin.

## Accessibility & Inclusion

- Keep the page responsive, semantic, keyboard operable, and visibly focused.
- Respect `prefers-reduced-motion`.
- Preserve form labels, inline validation, status feedback, and screen-reader associations.
- Do not rely on color, hover, or an image alone to communicate an action or fact.
