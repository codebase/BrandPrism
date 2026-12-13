# Brand Management, Collaboration & Distribution

This checklist follows a campaign from brand setup to creative review, delivery and license expiry. A checked box covers the specific behavior verified in the linked evidence. An open box means the capability is proposed or still needs end-to-end validation in BrandPrism.

## 13. Multi-Brand Management

The [brand model](../../internal/entity/brand.go) stores identity, color, logo and watermark references. The isolation checks below apply to the library, search results, generated content and exports.

### Workspaces & Libraries

- [ ] Manage multiple organizations in one deployment.
- [ ] Create and manage multiple brands within an organization.
- [ ] Represent subsidiaries with their own administrators.
- [ ] Browse a hierarchy of parent and child brands.
- [ ] Give each sub-brand its own visual identity.
- [ ] Maintain regional variants of a brand.
- [ ] Create a separate workspace for each client.
- [ ] Let an agency work across assigned client workspaces.
- [ ] Maintain an asset library for each brand.
- [ ] Maintain a global library of shared assets.
- [ ] Share selected assets between brands with explicit permissions.
- [ ] Switch the active brand while keeping its identity visible.
- [ ] Isolate tenants across requests, search indexes, storage and caches.

### Brand Settings

- [ ] Configure permissions separately for each brand.
- [ ] Define brand-specific metadata fields and defaults.
- [ ] Assign review workflows by brand.
- [ ] Set a default watermark for each brand.
- [ ] Choose AI models, policies and settings by brand.
- [ ] Set and monitor storage quotas per brand.
- [ ] Give each brand its own publishing portal.
- [ ] Map each brand to its own domain.

## 14. Brand Guidelines

### Authoring & Visual Identity

- [ ] Publish an interactive online brand book.
- [ ] Reorder sections and assets in a drag-and-drop editor.
- [ ] Document logo placement and usage.
- [ ] Present logo variations with their intended backgrounds and uses.
- [ ] Illustrate required clear space around each logo.
- [ ] Specify minimum logo sizes for screen and print.
- [ ] Show correct and incorrect usage side by side.
- [ ] Group brand colors into named palettes.
- [ ] Record HEX, RGB, CMYK and Pantone references for each color.
- [ ] Copy a selected color value to the clipboard.
- [ ] Document typography, type scale and spacing.
- [ ] Preview font families and weights with sample text.
- [ ] Offer licensed font files for download to permitted users.
- [ ] Publish a searchable icon library.
- [ ] Define the brand’s illustration style.
- [ ] Explain photography choices with approved examples.
- [ ] Document video framing, motion and editing conventions.
- [ ] Publish layout grids and spacing rules.

### Voice, Resources & Review

- [ ] Explain tone of voice with writing examples.
- [ ] Document the mission and brand values.
- [ ] Organize messaging frameworks by audience.
- [ ] Maintain approved taglines.
- [ ] Provide reusable boilerplate copy.
- [ ] Export design tokens for product teams.
- [ ] Provide copyable implementation snippets.
- [x] Package approved assets into [downloadable brand kits](../../frontend/tests/vitest/component/asset/managed-library.test.js).
- [ ] Export a brand book as a PDF.
- [ ] Keep a version history of guideline changes.
- [ ] Require approval for changes to published guidelines.
- [ ] Search guidelines with AI and link each answer to its source section.

## 15. Public & Private Brand Portals

The [public brand handlers](../../internal/api/public_brandkit.go) provide a starting point for published asset data. Each portal still needs a working reader experience and access checks.

### Audiences

- [ ] Publish a customizable public website.
- [ ] Create a private portal for approved partners.
- [ ] Provide employees with internal brand resources.
- [ ] Give agencies access to assigned creative materials.
- [ ] Distribute approved product materials to distributors.
- [ ] Give retailers access to approved point-of-sale assets.
- [ ] Offer a media and press portal for journalists.

### Appearance & Navigation

- [ ] Configure a custom portal domain.
- [ ] Choose a portal logo.
- [ ] Apply a custom color scheme.
- [ ] Select custom fonts.
- [ ] Edit the navigation menu.
- [ ] Customize the homepage.
- [ ] Create individual content pages.
- [ ] Arrange page elements with drag and drop.
- [ ] Feature selected collections on the homepage.
- [ ] Add hero banners with links to content.

### Content & Access

- [ ] Browse and search portal asset galleries.
- [ ] Download a brand kit from the portal.
- [ ] Publish press releases.
- [ ] Maintain company descriptions.
- [ ] Publish executive biographies.
- [ ] Offer approved executive headshots.
- [ ] Provide current product screenshots.
- [ ] Share selected pitch decks.
- [ ] Publish investor materials.
- [ ] Create a contact page.
- [ ] Publish frequently asked questions.
- [ ] Display applicable terms and conditions.
- [ ] Protect a portal with a password.
- [ ] Collect registration requests with a configurable form.
- [ ] Set viewing and download permissions per portal.
- [ ] Let visitors choose a supported language.
- [ ] Report portal visits, searches and downloads.

## 16. User & Permission Management

The [role registry](../../internal/auth/acl/roles.go) names several DAM roles. These proposed role templates describe the scope to validate for each one.

### Role Templates

- [ ] Give a super administrator explicit authority over deployment-wide settings.
- [ ] Limit an organization administrator to the assigned organization.
- [ ] Let a brand administrator manage a brand’s settings and membership.
- [ ] Let a digital asset manager curate assets and metadata.
- [ ] Let a brand manager maintain identity rules and brand kits.
- [ ] Give a creative director oversight of campaign reviews.
- [ ] Let a designer edit creative files and submit versions.
- [ ] Let a contributor upload assets within an assigned scope.
- [ ] Give a photographer access to assigned shoots and submissions.
- [ ] Allow a reviewer to annotate assigned proofs.
- [ ] Allow an approver to record a final decision.
- [ ] Let a legal reviewer evaluate rights and required disclosures.
- [ ] Give marketing users access to authorized campaign content.
- [ ] Give sales users access to approved collateral.
- [ ] Limit external agency users to assigned client projects.
- [ ] Restrict external vendors to approved submissions and deliverables.
- [ ] Give partners access to selected brand resources.
- [ ] Limit guests to explicitly shared content.
- [ ] Allow a read-only viewer to inspect assets without editing them.
- [ ] Define custom roles from individual permissions.

### Policy & Administration

- [ ] Assign users to groups.
- [ ] Manage department-level groups.
- [ ] Enforce role-based access control on the server.
- [ ] Evaluate access rules against user and resource attributes.
- [ ] Set folder-level permissions.
- [ ] Restrict access to individual collections.
- [ ] Set permissions on a single asset.
- [ ] Restrict viewing and editing of individual metadata fields.
- [ ] Grant download rights independently of viewing rights.
- [ ] Allow renditions while restricting the original file.
- [ ] Control who can generate content with AI.
- [ ] Grant temporary access to a defined scope.
- [ ] Expire grants automatically at the configured time.
- [ ] Delegate administration within a limited scope.
- [ ] Invite users and manage outstanding invitations.
- [ ] Import users in bulk.
- [ ] Inspect a user’s activity history.

## 17. Approval Workflows

### Lifecycle States

- [x] Default a newly created DAM asset record to [Draft](../../internal/entity/asset_test.go) in the database.
- [ ] Mark an asset as In progress while a contributor edits it.
- [ ] Submit a specific version for review.
- [ ] Return a version with Changes requested and the required edits.
- [x] Mark an accepted version as [Approved](../../internal/api/assets_test.go).
- [ ] Mark a declined version as Rejected and retain the reason.
- [ ] Schedule an approved version for future publication.
- [ ] Mark the released version as Published.
- [ ] Move an asset to Expired when its permitted use ends.
- [ ] Archive a retired asset with its review history.

### Routing & Decisions

- [ ] Build and edit approval flows visually.
- [ ] Add custom statuses and permitted transitions.
- [ ] Route sequential reviews in a defined order.
- [ ] Collect parallel decisions from multiple reviewers.
- [ ] Apply conditional steps based on asset metadata.
- [ ] Require all configured stages before publication.
- [ ] Route rights-sensitive work for legal approval.
- [ ] Route visual identity checks for brand approval.
- [ ] Request approval from an external client.
- [ ] Run AI preflight checks and present findings to a reviewer.
- [ ] Assign reviewers automatically from workflow rules.
- [ ] Set a deadline for each approval.
- [ ] Remind reviewers of outstanding decisions.
- [ ] Escalate overdue requests to the designated owner.
- [ ] Delegate pending approvals with an audit record.
- [ ] Approve multiple eligible versions in one action.
- [ ] Review and decide from a mobile device.
- [ ] Let a guest approve only the version shared for review.
- [ ] Attach comments to an approval decision.
- [ ] Show who decided what, when and on which version.
- [ ] Capture electronic sign-off against the reviewed version.
- [ ] Expire approval after a specified interval.
- [ ] Require renewed approval when the reviewed asset changes.
- [ ] Publish automatically after all required approvals and rights checks pass.

## 18. Creative Proofing

- [ ] Comment on an asset.
- [ ] Reply within a threaded conversation.
- [ ] Mention a teammate with @mentions.
- [ ] React to feedback with emoji.
- [ ] Annotate a still image.
- [ ] Draw freehand on a proof.
- [ ] Pin a comment to a precise location.
- [ ] Mark a rectangular region for feedback.
- [ ] Attach an annotation to a PDF page.
- [ ] Comment on a video timestamp.
- [ ] Comment on an audio timestamp.
- [ ] Step through video frame by frame during review.
- [ ] Compare two proof versions side by side.
- [ ] Resolve a comment.
- [ ] Reopen a resolved comment.
- [ ] Assign feedback to a teammate.
- [ ] Keep internal comments private from external reviewers.
- [ ] Collect client feedback in a shared review thread.
- [ ] Share a review link with a guest.
- [ ] Set a proofing deadline.
- [ ] Summarize open and resolved review items.
- [ ] Generate an AI feedback summary linked to the original comments.
- [ ] Export the review record as a report.

## 19. Project & Campaign Management

- [ ] Create and maintain projects.
- [ ] Group related work under a campaign.
- [ ] Write and share creative briefs.
- [ ] Request an existing asset through a form.
- [ ] Collect new creative work requests through an intake form.
- [ ] Break tasks into subtasks.
- [ ] Assign work to individuals or teams.
- [ ] Set priorities.
- [ ] Track due dates.
- [ ] Define task dependencies.
- [ ] Mark project milestones.
- [ ] Move work across a Kanban board.
- [ ] View scheduled work on a calendar.
- [ ] Inspect a project timeline.
- [ ] Start a project from a reusable template.
- [ ] Start a campaign from a reusable template.
- [ ] Organize a campaign’s deliverables in asset collections.
- [ ] Set a campaign budget and compare it with costs.
- [ ] Allocate production resources to tasks.
- [ ] Track each expected deliverable.
- [ ] See the approval state of each deliverable.
- [ ] Report production status by campaign.
- [ ] Compare workload across team members.
- [ ] Schedule campaign publishing by channel.
- [ ] Generate an editable project brief with AI.
- [ ] Generate a draft task list from a brief with AI.
- [ ] Flag missing campaign assets and outstanding approvals.

## 20. Notifications & Activity

### Channels & Subscriptions

- [ ] Read notifications inside BrandPrism.
- [ ] Receive email notifications.
- [ ] Receive device push notifications.
- [ ] Send selected events to Slack.
- [ ] Send selected events to Microsoft Teams.
- [ ] Browse a chronological activity feed.
- [ ] Follow a single asset.
- [ ] Follow a folder.
- [ ] Follow a collection.
- [ ] Follow a campaign.

### Events & Preferences

- [ ] Alert subscribers to new uploads.
- [ ] Notify followers when a new version arrives.
- [ ] Notify assigned approvers of requests.
- [ ] Notify participants about new comments.
- [ ] Alert users when someone mentions them.
- [ ] Notify an owner when a shared asset is downloaded.
- [ ] Remind owners of upcoming asset expiration.
- [ ] Remind owners to renew licenses.
- [ ] Report processing failures with a link to the affected job.
- [ ] Notify the requester when AI processing finishes.
- [ ] Offer a daily activity digest.
- [ ] Offer a weekly activity digest.
- [ ] Choose notification channels and event types per user.

## 21. Smart Downloads & Renditions

The [asset download handler](../../internal/api/assets_download.go) includes initial size options. Validate each export against its requested dimensions, format and permissions, including failure cases.

### Export Controls

- [ ] Download the original asset when authorized.
- [ ] Enter custom image dimensions.
- [ ] Choose preset image sizes.
- [ ] Specify a custom aspect ratio.
- [ ] Convert the file format on export.
- [ ] Configure compression.
- [ ] Set image output quality.
- [ ] Select a DPI value for print.
- [ ] Convert between color profiles.
- [ ] Convert between RGB and CMYK.
- [ ] Preserve a transparent background in compatible formats.
- [ ] Download a watermarked copy.
- [ ] Apply a user-specific watermark.
- [ ] Apply a brand-specific watermark.
- [ ] Strip embedded metadata from an export.
- [ ] Strip GPS information while retaining other permitted metadata.
- [ ] Rename downloads with a filename template.
- [ ] Bundle selected files into a ZIP archive.
- [ ] Download a whole folder.
- [ ] Download a whole collection.
- [ ] Choose a particular asset version to download.
- [ ] Choose a video resolution.
- [ ] Export an audio-only version.
- [ ] Save a custom download preset.
- [ ] Request permission for a restricted download.
- [ ] Collect the intended use on a download form.
- [ ] Inspect download history by asset and user.

### Proposed One-Click Presets

These initial preset values are editable product targets. Dimensions are width × height in pixels.

- [ ] Instagram square at 1080 × 1080.
- [ ] Instagram portrait at 1080 × 1350.
- [ ] Stories and Reels at 1080 × 1920.
- [ ] LinkedIn landscape at 1200 × 627.
- [ ] Facebook landscape at 1200 × 630.
- [ ] YouTube thumbnail at 1280 × 720.
- [ ] Full HD at 1920 × 1080.
- [ ] 4K at 3840 × 2160.
- [ ] Website output optimized for WebP or AVIF.
- [ ] Email output compressed as JPG or PNG.
- [ ] High-resolution print output with the selected print profile.
- [ ] Presentation image optimized for a 16:9 slide.
- [ ] Square product image for e-commerce.
- [ ] Original master file with no changes.

## 22. Sharing & Distribution

- [x] Create an [expiring share link](../../internal/api/asset_links_test.go) for one approved version.
- [ ] Create a private share link for named recipients.
- [ ] Protect a link with a password.
- [ ] Expire a link at a selected date and time.
- [ ] Issue a single-use link.
- [ ] Limit the number of downloads per link.
- [ ] Restrict access to specific recipients.
- [ ] Verify a recipient’s email before access.
- [ ] Limit recipients to approved domains.
- [ ] Offer a view-only share.
- [ ] Permit downloads on a share.
- [ ] Require a watermark on shared copies.
- [ ] Share a single asset.
- [ ] Share a folder.
- [ ] Share a collection.
- [ ] Share a lightbox of shortlisted assets.
- [ ] Create a review link with feedback controls.
- [ ] Apply branding to share pages.
- [ ] Add a custom message to a share.
- [ ] Generate a QR code for a link.
- [ ] Send a share link by email.
- [ ] Generate embed codes.
- [ ] Issue a direct file URL.
- [x] [Revoke an active link](../../internal/api/asset_links_test.go).
- [ ] Track opens and downloads per share.
- [ ] Report recipient activity.
- [ ] Apply automatic expiration rules to newly created links.
- [ ] Keep a stable link pointed at the latest approved version.

## 23. Dynamic Asset Delivery & CDN

- [ ] Deliver permitted assets through a global CDN.
- [ ] Provide a permanent URL for an asset.
- [ ] Address a specific asset version by URL.
- [ ] Resize images on request.
- [ ] Crop images on request.
- [ ] Convert formats on request.
- [ ] Choose an image format supported by the browser.
- [ ] Supply responsive image sources for different viewports.
- [ ] Optimize delivery quality automatically.
- [ ] Suggest a focal point with AI.
- [ ] Keep faces in frame when cropping.
- [ ] Keep products in frame when cropping.
- [ ] Adapt output to the requesting device.
- [ ] Apply watermarks during delivery.
- [ ] Authorize requests with signed URLs.
- [ ] Support token-based access to restricted content.
- [ ] Restrict hotlinking from unauthorized sites.
- [ ] Invalidate cached copies after a change or withdrawal.
- [ ] Replace delivered assets automatically when an approved update is available.
- [ ] Embed an asset gallery.
- [ ] Embed a carousel.
- [ ] Embed a video player.
- [ ] Track where distributed assets are used.
- [ ] Report bandwidth consumption.
- [ ] Block expired content on direct and cached delivery paths.

## 24. Digital Rights Management

### Ownership & Permissions

- [ ] Record copyright ownership.
- [ ] Store required creator attribution.
- [ ] Record photographer details.
- [ ] Maintain license records per asset.
- [ ] Associate signed license agreements with their assets.
- [ ] Link model releases to covered assets.
- [ ] Link property releases to covered assets.
- [ ] Track consent, scope and withdrawal.
- [ ] Specify commercial usage rights.
- [ ] Enforce editorial-only restrictions.
- [ ] Restrict usage by geography.
- [ ] Restrict usage by channel.
- [ ] Restrict usage by campaign.
- [ ] Set a permitted duration of use.
- [ ] Record license start dates.
- [ ] Record license expiration dates.

### Enforcement & Review

- [ ] Schedule renewal reminders.
- [ ] Expire usage rights automatically.
- [ ] Unpublish content when rights expire.
- [ ] Restrict downloads according to verified rights.
- [ ] Record acceptance of the applicable terms.
- [ ] Collect the proposed purpose of use.
- [ ] Attach supporting rights documentation.
- [ ] Route rights decisions through an approval workflow.
- [ ] Record and enforce permission for AI training.
- [ ] Record and enforce permission for AI generation.
- [ ] Extract proposed license terms from contracts with AI for human review.
- [ ] Flag conflicting rights records and refer uncertain cases to a human reviewer.
- [ ] Base permission decisions on verified records and keep AI suggestions separate until confirmed.
- [ ] Keep an asset usage history.
- [ ] Track license costs and renewals.
