# Brand Management, Collaboration & Distribution

This checklist follows a campaign from brand setup to creative review, delivery and license expiry. A checked box covers the specific behavior verified in the linked evidence. An open box means the capability is proposed or still needs end-to-end validation in BrandPrism.

## 13. Multi-Brand Management

Saved brands and campaigns organize one shared library. [Human visibility](../../internal/api/assets.go#L54) depends on the role, owner, review state and expiry. [Guided agent connections](platform.md#32-developer-platform--mcp) have a separate brand restriction. These checks describe the [current source build](setup.md#build-from-source).

### Workspaces & Libraries

- [ ] Manage multiple organizations in one deployment.
- [x] [Create and edit multiple brand kits](../../internal/api/brands_test.go#L57) in one library. New kits start private.
- [x] [Preserve unsaved edits](../../frontend/tests/vitest/component/asset/saved-brand-kits.test.js#L529) if someone else updates the kit first.
- [ ] Represent subsidiaries with their own administrators.
- [ ] Browse a hierarchy of parent and child brands.
- [ ] Give each sub-brand its own visual identity.
- [ ] Maintain regional variants of a brand.
- [ ] Create a separate workspace for each client.
- [ ] Let an agency work across assigned client workspaces.
- [x] Browse [managed files for a selected brand](../../frontend/tests/vitest/component/asset/managed-library.test.js#L150).
- [ ] Maintain an isolated asset library for each brand.
- [ ] Maintain a global library of shared assets.
- [ ] Share selected assets between brands with explicit permissions.
- [x] [Switch saved brands across the brand pages](../../frontend/tests/vitest/component/asset/saved-brand-resources.test.js) and prompt for a selection when a kit is unavailable.
- [x] [Assign new uploads to the selected saved brand and campaign](../../frontend/tests/vitest/component/asset/managed-library.test.js). Changing destinations cancels a pending file selection.
- [ ] Isolate tenants across requests, search indexes, storage and caches.

### Brand Settings

- [x] [Limit a guided agent to one saved brand](../../frontend/tests/vitest/page/settings/agents.test.js#L75) and choose its actions.
- [ ] Configure human membership and permissions separately for each brand.
- [ ] Define brand-specific metadata fields and defaults.
- [ ] Assign review workflows by brand.
- [ ] Set a default watermark for each brand.
- [ ] Choose AI models, policies and settings by brand.
- [ ] Set and monitor storage quotas per brand.
- [ ] Give each brand its own publishing portal.
- [ ] Map each brand to its own domain.

## 14. Brand Guidelines

### Authoring & Visual Identity

[Save the kit](setup.md#prepare-the-brand) with guidance on where to use each mark. A [connected agent](setup.md#try-a-homepage-review) can read the palette with brand access and needs asset read permission to see eligible variants.

- [ ] Publish an interactive online brand book.
- [ ] Reorder sections and assets in a drag-and-drop editor.
- [x] [Edit written guidelines, typography and primary and secondary colors](../../frontend/src/component/asset/saved-brand-kits.vue#L50).
- [x] Designate an [approved, unexpired logo belonging to the brand](../../internal/api/brands_test.go#L103).
- [x] Name up to 12 [alternate logos](../../internal/api/brand_identity_test.go) using distinct, approved files from the same brand. Keep the official logo separate.
- [ ] Illustrate logo placement and usage with layout examples.
- [ ] Preview each variant against its intended backgrounds alongside usage examples.
- [ ] Illustrate required clear space around each logo.
- [ ] Specify minimum logo sizes for screen and print.
- [ ] Show correct and incorrect usage side by side.
- [x] Save up to 24 [additional named swatches in order](../../internal/api/brand_identity_test.go) using `#RRGGBB` values.
- [ ] Organize a brand’s swatches into multiple named palettes.
- [ ] Add RGB, CMYK and Pantone references alongside saved HEX values.
- [x] Copy a [starter kit color as HEX](../../frontend/tests/vitest/component/asset/brand-panels.test.js#L52).
- [x] [Copy hex colors from a saved palette](../../frontend/tests/vitest/component/asset/saved-brand-kits.test.js#L250).
- [x] [Check alternate logos on white or charcoal](../../frontend/tests/vitest/component/asset/saved-brand-kits.test.js#L367) without editing the file.
- [ ] Define structured type scales and spacing rules.
- [x] Preview the [two starter kit font stacks](../../frontend/tests/vitest/component/asset/brand-panels.test.js#L69).
- [ ] Preview custom font families and weights with sample text.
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
- [x] Export [starter kit color variables as CSS](../../frontend/tests/vitest/component/asset/brand-panels.test.js#L52).
- [x] [Export a saved brand’s colors as CSS variables](../../frontend/tests/vitest/component/asset/brand-identity.test.js).
- [ ] Export design tokens for typography and spacing.
- [x] Copy [CSS declarations for starter kit fonts](../../frontend/tests/vitest/component/asset/brand-panels.test.js#L84).
- [ ] Generate implementation snippets from a saved brand kit.
- [x] [Package the saved identity and approved logo originals with usage terms](../../frontend/tests/vitest/common/identity-export.test.js). Recheck versions and rights before completing the archive.
- [x] Browse [approved templates and press files by brand and exact keyword](../../frontend/tests/vitest/component/asset/brand-files.test.js).
- [x] Package [selected approved revisions in a downloadable ZIP](../../frontend/tests/vitest/component/asset/managed-library.test.js#L914).
- [ ] Export a brand book as a PDF.
- [ ] Keep a version history of guideline changes.
- [ ] Require approval for changes to published guidelines.
- [ ] Search guidelines with AI and link each answer to its source section.

## 15. Public & Private Brand Portals

The public endpoints return JSON. A visitor-facing portal and its publication workflow remain open.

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

- [x] Return [public kit and press data](../../internal/api/public_brandkit_test.go#L43) only for an enabled public brand, excluding expired assets.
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

The [managed asset role tests](../../internal/api/assets_test.go#L643) show which roles currently have access. A name in the [role registry](../../internal/auth/acl/roles.go) alone grants no managed asset permissions.

### Role Templates

- [ ] Give a super administrator explicit authority over deployment-wide settings.
- [ ] Limit an organization administrator to the assigned organization.
- [ ] Let a brand administrator manage a brand’s settings and membership.
- [x] Grant asset administrators [managed asset creation and review permissions](../../internal/api/assets_test.go#L648).
- [ ] Let a brand manager maintain identity rules and brand kits.
- [ ] Give a creative director oversight of campaign reviews.
- [ ] Let a designer edit creative files and submit versions.
- [x] Let contributors [upload drafts and submit their own work](../../internal/api/assets_test.go#L318) without approval or sharing privileges.
- [ ] Limit a contributor’s uploads to assigned brands or projects.
- [ ] Give a photographer access to assigned shoots and submissions.
- [ ] Allow a reviewer to annotate assigned proofs.
- [x] Let reviewers [approve or reject submitted work](../../internal/api/assets_test.go#L338).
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
- [x] Enforce [server-side managed asset permissions](../../internal/api/assets.go#L89) for viewing, editing, approval, sharing and download.
- [x] Hide [a contributor’s drafts](../../internal/api/assets_test.go#L322) from other contributors and reviewers.
- [ ] Evaluate access rules against user and resource attributes.
- [ ] Set folder-level permissions.
- [ ] Restrict access to individual collections.
- [ ] Set permissions on a single asset.
- [ ] Restrict viewing and editing of individual metadata fields.
- [x] Grant an agent [original downloads separately from identity lookup](../../frontend/tests/vitest/page/auth/consent.test.js#L88).
- [ ] Configure download and view permissions independently for individual users.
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
- [x] Submit the [current revision for review](../../internal/api/assets_test.go#L200).
- [ ] Return a version with Changes requested and the required edits.
- [x] Mark an accepted version as [Approved](../../internal/api/assets_test.go#L203).
- [x] [Reject a version and retain the reviewer’s note](../../internal/api/assets_test.go#L344).
- [ ] Schedule an approved version for future publication.
- [ ] Mark the released version as Published.
- [ ] Add a distinct Expired lifecycle state when permitted use ends.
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
- [x] Add [a decision note](../../frontend/tests/vitest/component/asset/managed-library.test.js#L651) and opt in to sharing it with the submitting agent. Notes stay private from agents by default.
- [x] [Reset sharing consent](../../frontend/tests/vitest/component/asset/managed-library.test.js#L686) when the note, recipient or revision changes.
- [x] Supersede [previously shared feedback](../../internal/api/mcp_files_test.go#L435) when the latest decision is private.
- [x] Show the [decision, user, date and version](../../frontend/src/component/asset/managed-inspector.vue#L162) in the file’s activity history.
- [ ] Capture electronic sign-off against the reviewed version.
- [ ] Expire approval after a specified interval.
- [x] [Require renewed approval](../../internal/api/assets_test.go#L220) for a replacement file.
- [ ] Publish automatically after all required approvals and rights checks pass.

## 18. Creative Proofing

- [ ] Comment on an asset outside the review process.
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
- [x] [Create a campaign within a brand](../../frontend/tests/vitest/component/asset/saved-brand-kits.test.js#L106) and [link managed files](../../frontend/tests/vitest/component/asset/managed-library.test.js#L879) to it.
- [x] Reject [saved campaigns from another brand](../../internal/api/brands_test.go#L85) while preserving legacy text labels.
- [x] [Rename a campaign and save a team brief or due date](../../internal/api/brand_campaign_test.go) under **Brand Kits → Details → Edit Campaign**. The brief allows up to 4,096 characters.
- [x] [Share a brief and due date with authorized agents](setup.md#set-up-a-campaign-brief). Sharing starts off. Editing the name, brief or date clears the checkbox. Agents need [separate access to briefs and assets](../../internal/mcp/tool_campaigns_test.go).
- [ ] Request an existing asset through a form.
- [ ] Collect new creative work requests through an intake form.
- [ ] Break tasks into subtasks.
- [ ] Assign work to individuals or teams.
- [ ] Set priorities.
- [ ] Track due dates for individual tasks.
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
- [x] [Show file counts by approval state](../../internal/api/brand_campaign_test.go) in campaign details. Each team member sees counts for the files they can access.
- [ ] Report production status across campaigns.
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
- [x] Record [per-asset activity](../../internal/api/assets.go#L356) with the acting user, action, note and revision.
- [x] Inspect [activity for a registered agent](../../internal/api/agents_test.go#L130).
- [ ] Browse a chronological feed across the library.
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

- [x] Download the [original file when permitted](../../internal/api/assets_test.go#L205).
- [ ] Enter custom image dimensions.
- [x] Download a [small JPEG rendition through the API](../../internal/api/assets_test.go#L495).
- [ ] Choose from multiple preset sizes in the interface.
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
- [x] Bundle [eligible approved files](../../frontend/tests/vitest/component/asset/managed-library.test.js#L914) into a ZIP and reject expired or unauthorized selections.
- [ ] Download a whole folder.
- [ ] Download a whole collection.
- [x] Download a [chosen historical revision](../../frontend/tests/vitest/component/asset/managed-library.test.js#L858) when permitted.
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
- [x] Allow holders of a [valid share link](../../internal/api/asset_links_test.go#L89) to download the approved file.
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
- [x] [Cap share link lifetime](../../internal/api/asset_links_test.go#L73) at the end of the asset’s last permitted UTC day.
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

- [x] Record the [rights owner](../../frontend/src/component/asset/managed-rights.vue) for a managed asset.
- [x] Store the [required credit line](../../internal/api/assets_test.go) for reviewers and authorized agents.
- [ ] Record photographer details.
- [x] Save [usage terms on each managed asset](../../frontend/tests/vitest/component/asset/managed-library.test.js#L639).
- [ ] Maintain multiple structured license records per asset.
- [ ] Associate signed license agreements with their assets.
- [ ] Link model releases to covered assets.
- [ ] Link property releases to covered assets.
- [ ] Track consent, scope and withdrawal.
- [ ] Specify commercial usage rights.
- [ ] Enforce editorial-only restrictions.
- [ ] Restrict usage by geography.
- [ ] Restrict usage by channel.
- [ ] Restrict usage by campaign.
- [ ] Set a relative duration of use from the license start date.
- [x] Record [license start dates](../../internal/entity/asset_rights.go) in UTC.
- [x] Set the [last permitted date of use](../../frontend/tests/vitest/component/asset/managed-library.test.js#L639) for a managed asset.

### Enforcement & Review

- [ ] Schedule renewal reminders.
- [x] [Restrict sharing and agent access](../../internal/mcp/tool_assets_test.go#L149) per file, including the current logo and variants.
- [x] Block [downloads and approval before the first permitted day](../../internal/api/assets_test.go#L242).
- [x] Block [managed downloads and approval after expiry](../../internal/api/assets_test.go#L231).
- [x] Block [expired asset share links](../../internal/api/asset_links_test.go#L116).
- [ ] Unpublish content when rights expire.
- [ ] Evaluate verified territory, purpose and channel restrictions before download.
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
