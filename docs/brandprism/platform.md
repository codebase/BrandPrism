# Media Tools, Integrations & Platform

This checklist covers sections 25–38 of the BrandPrism roadmap. A checked item links to the implementation or tests in the [current source build](setup.md#build-from-source). Unchecked items are proposals or still need end-to-end validation in BrandPrism. Named providers are integration targets.

## 25. Video Management

### Playback & Editing

- [x] Offer [browser playback controls](../../frontend/src/component/asset/managed-inspector.vue#L31) for [downloadable MP4 and WebM files up to 32 MiB](../../frontend/src/component/asset/managed-inspector.vue#L276).
- [ ] Verify playback and seeking across supported browsers and codecs.
- [ ] Transcode uploaded videos automatically for playback.
- [ ] Adapt streaming quality to the viewer’s connection.
- [ ] Choose a frame as the thumbnail.
- [ ] Trim the start or end of a video.
- [ ] Save a selected time range as a separate clip.
- [ ] Merge selected clips in order.
- [ ] Compress a video to a target file size.
- [ ] Export video at another resolution.
- [ ] Convert the aspect ratio for a destination.
- [ ] Extract still frames.
- [ ] Export a clip as an animated GIF.
- [ ] Extract the audio track.
- [ ] Manage multiple subtitle tracks.
- [ ] Toggle closed captions that include relevant sounds.
- [ ] Edit a time-aligned transcript.
- [ ] Add chapter markers.
- [ ] Pin annotations to a timecode.
- [ ] Compare video versions and identify the published cut.
- [ ] Apply a watermark to a video rendition.
- [ ] Embed a player on an external page.

### AI Video Tools

- [ ] Transcribe speech automatically.
- [ ] Distinguish speakers in a transcript.
- [ ] Generate timed subtitles.
- [ ] Translate subtitle tracks.
- [ ] Identify scenes and their time ranges.
- [ ] Detect individual shot boundaries.
- [ ] Track an object across frames.
- [ ] Locate appearances of a brand logo.
- [ ] Search inside a video and jump to the matching time.
- [ ] Suggest chapter titles and boundaries.
- [ ] Assemble a highlight reel for review.
- [ ] Suggest short clips from a longer recording.
- [ ] Reframe a clip vertically while following the subject.
- [ ] Detect and remove silent intervals.
- [ ] Summarize the video with references to relevant scenes.
- [ ] Recommend thumbnail frames.
- [ ] Generate a new video from a creative brief.
- [ ] Extend an existing clip with generated footage.
- [ ] Enhance footage and retain the original for comparison.

## 26. Audio Management

- [ ] Play audio in the library.
- [ ] Preview a waveform and seek to a position.
- [ ] Trim a selected audio range.
- [ ] Convert audio formats.
- [ ] Normalize loudness.
- [ ] Transcribe an audio recording.
- [ ] Search transcripts and play the matching passage.
- [ ] Add timestamped comments.
- [ ] Reduce background noise.
- [ ] Remove silent passages.
- [ ] Categorize music by genre or mood.
- [ ] Estimate tempo in beats per minute.
- [ ] Create an audio fingerprint for matching.
- [ ] Flag duplicate recordings across encodings.
- [ ] Manage voiceover takes.
- [ ] Associate music tracks with license records.
- [ ] Organize podcast episodes and source recordings.
- [ ] Generate synthetic voiceovers only for voices with recorded consent covering the intended use.
- [ ] Create and review multilingual dubs.

## 27. Dynamic Templates & Creative Editor

### Design Tools

- [ ] Arrange objects in a drag-and-drop editor.
- [ ] Reorder, hide and lock layers.
- [ ] Add and format text.
- [ ] Draw and style shapes.
- [ ] Place images from the library.
- [ ] Align elements with guides.
- [ ] Snap elements to a configurable grid.
- [ ] Choose colors from the active brand palette.
- [ ] Choose brand fonts.
- [ ] Insert an approved logo.
- [ ] Lock required template elements.
- [ ] Define which regions a user can edit.
- [ ] Grant template access by role.
- [ ] Track template versions.
- [ ] Set custom canvas dimensions.
- [ ] Resize a layout automatically for another format.

### Production & Export

- [ ] Bind text and images to variable fields.
- [ ] Generate one variation per imported CSV row.
- [ ] Personalize collateral for a recipient.
- [ ] Customize a template for a region.
- [ ] Localize a template for a language.
- [ ] Export print-ready files with bleed and trim settings.
- [ ] Export a PDF.
- [ ] Export graphics for a social channel.
- [ ] Suggest layouts with AI.
- [ ] Draft copy for editable text regions.
- [ ] Generate design variations while respecting locked elements.
- [ ] Check a design against brand rules before export.

### Template Library

- [ ] Business cards.
- [ ] Flyers.
- [ ] Brochures.
- [ ] Posters.
- [ ] Social posts.
- [ ] Advertisements.
- [ ] Email banners.
- [ ] Presentation slides.
- [ ] Product sheets.
- [ ] Sales collateral.
- [ ] Event materials.
- [ ] Digital signage.
- [ ] E-commerce graphics.

## 28. Product Information & E-Commerce

- [ ] Maintain a product catalog.
- [ ] Look up products by SKU.
- [ ] Distinguish product variants.
- [ ] Group related products into families.
- [ ] Curate product image galleries.
- [ ] Store specifications with units.
- [ ] Manage product descriptions.
- [ ] Link packaging artwork to the correct product.
- [ ] Attach product documentation.
- [ ] Associate one asset with multiple products and vice versa.
- [ ] Label product photographs by viewing angle.
- [ ] Present a 360-degree product view.
- [ ] Manage product videos.
- [ ] Check assets against marketplace-specific requirements.
- [ ] Score image coverage against each product’s required views.
- [ ] Remove product backgrounds automatically.
- [ ] Produce white-background product images.
- [ ] Generate lifestyle scenes using approved product references.
- [ ] Draft descriptions from verified product data.
- [ ] Package files for a selected marketplace.
- [ ] Generate a product feed.
- [ ] Exchange product metadata with a product information management (PIM) system.
- [ ] Synchronize approved assets with storefronts.

## 29. Localization & Translation

- [ ] Switch the interface language.
- [ ] Store localized metadata values.
- [ ] Search across languages.
- [ ] Link regional variants to the same source asset.
- [ ] Assign translation and review steps.
- [ ] Reuse approved translations from translation memory.
- [ ] Apply an approved terminology glossary.
- [ ] Generate draft translations with AI.
- [ ] Translate text embedded in images.
- [ ] Translate documents.
- [ ] Translate subtitles while preserving timing.
- [ ] Translate voiceover scripts and link localized recordings.
- [ ] Apply regional brand guidelines.
- [ ] Route reviews to country-specific approvers.
- [ ] Choose localized templates.
- [ ] Enforce rights by region.
- [ ] Publish the correct variant for a locale.

## 30. Workflow Automation

- [ ] Connect triggers, conditions and actions in a visual workflow builder.

### Triggers

- [ ] An asset is uploaded.
- [ ] An asset is modified.
- [ ] A version is created.
- [ ] A metadata field changes.
- [ ] A reviewer approves an asset.
- [ ] A reviewer rejects an asset.
- [ ] A user downloads an asset.
- [ ] An asset is published.
- [ ] An asset expires.
- [ ] A collection changes.
- [ ] AI analysis finishes.
- [ ] A scheduled date arrives.
- [ ] A webhook arrives.

### Actions

- [ ] Add tags.
- [ ] Update metadata fields.
- [ ] Move an asset.
- [ ] Rename an asset.
- [ ] Create a collection from the triggering event.
- [ ] Generate renditions.
- [ ] Apply a watermark.
- [ ] Run AI analysis.
- [ ] Generate captions.
- [ ] Generate translations.
- [ ] Request approval from the assigned reviewer.
- [ ] Assign a task.
- [ ] Send a notification.
- [ ] Publish an asset.
- [ ] Unpublish an asset.
- [ ] Archive an asset.
- [ ] Synchronize with an external system.
- [ ] Call an external API.

### Example Workflow

When a photographer uploads a campaign folder, flag duplicates, suggest descriptions and keywords, create web renditions, check brand rules and send candidate images to the creative director for approval.

## 31. Integrations

- [ ] Open and save assets in Adobe Photoshop, Illustrator, InDesign, Premiere Pro and After Effects.
- [ ] Insert approved assets into Figma, Canva and Sketch.
- [ ] Import and synchronize files with Google Drive, Dropbox, Box and OneDrive.
- [ ] Connect object storage from Amazon S3, Cloudflare R2, Azure Blob Storage and Google Cloud Storage.
- [ ] Select and embed assets in WordPress, Contentful, Drupal, Webflow and Sanity.
- [ ] Deliver product media to Shopify, WooCommerce, Magento and BigCommerce.
- [ ] Supply campaign assets to HubSpot, Salesforce, Mailchimp and Klaviyo.
- [ ] Send review notifications to Slack, Microsoft Teams and Discord.
- [ ] Link tasks in Asana, Jira, Monday.com, Trello and ClickUp.
- [ ] Publish approved media to Instagram, Facebook, LinkedIn, YouTube and TikTok.
- [ ] Insert assets into Google Workspace, Microsoft 365 and Notion.
- [ ] Expose workflow triggers and actions to Zapier, Make and n8n.
- [ ] Connect user identity through Okta, Microsoft Entra ID, Google and Keycloak.
- [x] Prepare [AI Power Grid requests and select a local candidate for review](../../scripts/test/brandprism-grid.test.mjs#L39) with the [standalone helper](grid.md). Tests simulate provider responses.
- [ ] Select AI services from OpenAI, Google, Anthropic and other hosted or local model providers.
- [ ] Connect GitHub workflows and developer tools through REST, webhooks and the Model Context Protocol (MCP).
- [ ] Export usage events to Google Analytics and custom business intelligence tools.
- [ ] Synchronize product data with Akeneo, Pimcore and other PIM systems.

## 32. Developer Platform & MCP

### API & Developer Tools

- [x] Expose [managed file upload, metadata, review, download and revision operations](../../internal/api/assets_test.go#L177) through REST.
- [ ] Query linked assets through GraphQL.
- [x] Run an [authenticated MCP server](../../internal/mcp/server.go) with read tools and optional agent submissions.
- [ ] Issue, rotate and revoke API keys.
- [x] Guide an agent through [OAuth registration](../../frontend/tests/vitest/page/settings/agents.test.js#L75) and verify [S256 PKCE](../../internal/auth/oauth/pkce_test.go#L31).
- [x] Display [the assigned brand and requested actions at consent](../../frontend/tests/vitest/page/auth/consent.test.js#L88) and require the `mcp` scope.
- [ ] Scope service accounts to required resources.
- [ ] Subscribe to outbound webhooks.
- [ ] Sign webhook events for recipient verification.
- [ ] Configure API rate limits.
- [ ] Report API usage by client.
- [ ] Provide interactive API documentation.
- [ ] Publish a JavaScript SDK.
- [ ] Publish a Python SDK.
- [ ] Publish a Go SDK.
- [x] Index local media from the [PhotoPrism command-line interface](../../internal/commands/index.go).
- [ ] Embed an asset picker in another application.
- [ ] Operate a headless DAM through documented APIs.
- [ ] Load custom plugins.
- [ ] Configure custom AI processing pipelines.
- [ ] Browse and install connectors from an integration marketplace.
- [ ] Test integrations in an isolated sandbox.
- [ ] Version the API and document compatibility.
- [ ] Import assets in bulk through the API.
- [ ] Export assets in bulk through the API.

### MCP Tools

- [x] Export [connection settings](../../frontend/src/common/agent-profile.mjs) for one registered client and [verify consent](../../scripts/brandprism-connect.mjs).
- [x] [Follow authorized changes](../../internal/mcp/tool_watch_events.go) to briefs, reviews, files and rights through a polling subscription.
- [x] [Rank concepts in visual metadata](../../internal/mcp/tool_asset_visual.go) and fetch [small PNGs](../../internal/mcp/tool_asset_preview.go) with download permission.
- [x] [Compare kit and brief revisions](../../internal/api/asset_submission.go) for each submitted design.

**Settings → Agents** starts with read access to one brand’s identity (`mcp brands`). Add `assets` to read approved materials, resolve the logo and list campaigns. Brief access, download, submission and revision each require additional permission on the client. See the [setup guide](setup.md#connect-an-agent) and [tool contract](../../internal/mcp/README.md#brandprism-access). The older `v0.1.0-preview.1` installer has only the [catalog-wide DAM metadata tools](setup.md#catalog-wide-metadata-access).

- [x] [Register an agent for one brand](../../frontend/tests/vitest/page/settings/agents.test.js#L75) and [deny another brand’s kit](../../internal/api/mcp_files_test.go#L171).
- [x] [Rotate the client ID on permission changes](../../frontend/tests/vitest/page/settings/agents.test.js#L353) and disable the old registration.
- [x] [Inspect agent activity and revoke access](../../internal/api/agents_test.go#L130).
- [x] [Filter committed submissions before paging](../../internal/api/agents_test.go#L193) and [open the current revision for review](../../frontend/tests/vitest/component/asset/managed-library.test.js).
- [x] [Identify the submitting agent](../../internal/api/asset_submission.go) independently of consent to share a review note. Show [reported model labels in version history](../../frontend/tests/vitest/component/asset/managed-inspector.test.js).
- [x] Search [approved or published brand assets](../../internal/mcp/tool_assets_test.go).
- [x] Retrieve [brand guidelines and typography](../../internal/mcp/tool_brands.go#L181).
- [x] Retrieve the [designated logo record](../../internal/mcp/tool_brands.go#L198) when approved or published and visible to the caller.
- [x] Retrieve [saved brand colors](../../internal/mcp/tool_assets_test.go#L83).
- [x] Find approved images by filtering [`search_assets` by type and approval state](../../internal/mcp/tool_assets.go#L149).
- [x] Retrieve [recorded terms and expiry](../../internal/mcp/tool_asset_details.go).
- [ ] Determine whether a specific use complies with the recorded rights.
- [x] Download [eligible current originals](../../internal/api/mcp_files.go) with explicit permission.
- [x] [Upload a new asset](../../internal/api/mcp_files_test.go#L183) and record [a supplied model label](../../internal/api/mcp_files.go#L132) for generated work.
- [x] [Check a submission receipt](../../internal/api/mcp_submission_status.go#L91) with `get_submission_status`. This requires the same client, user, brand and current revision, active submission access and valid rights.
- [x] Return [only feedback explicitly shared for the current decision](../../internal/api/mcp_files_test.go#L430). The [helper](../../scripts/test/brandprism-mcp.test.mjs#L102) treats the text as data and takes no further action.
- [x] [Revise the same agent’s current submission](../../internal/api/mcp_files.go#L172) while in review or rejected, with versioning and revision access enabled.
- [ ] Create a collection.
- [ ] Generate a scoped download link.
- [x] Request [human review](../../internal/api/mcp_files_test.go) with each submission or revision.
- [x] Filter [campaign materials by saved campaign UID](../../internal/mcp/tool_assets.go#L138).
- [x] [Page through campaign names and UIDs](../../internal/mcp/tool_campaigns_test.go) with `list_campaigns` when the kit’s first 100 entries are insufficient.
- [x] Read an [explicitly shared brief](../../internal/mcp/README.md#campaigns) with `get_campaign_brief`. The managed agent needs both `assets` and `briefs` permissions and the `mcp brands assets` scopes. The campaign’s sharing setting controls access to its brief and optional due date.
- [x] [Reject stale transfers](../../internal/api/mcp_files_test.go#L200) when the agent supplies `expected_brief_revision` and the shared brief changes during an upload.
- [ ] Check a design against brand guidelines.
- [x] Retrieve [version lineage, AI status and model names](../../internal/mcp/tool_asset_details_test.go).

## 33. Analytics & Reporting

### Library & Engagement

- [ ] Count total assets.
- [ ] Measure storage usage.
- [ ] Plot storage growth over time.
- [ ] Report bandwidth consumption.
- [ ] Track upload volume.
- [ ] Track download volume.
- [ ] Rank assets by views.
- [ ] Rank assets by downloads.
- [ ] Rank assets by shares.
- [ ] Identify infrequently used assets.
- [ ] Find assets with no recorded use.
- [ ] Review user activity.
- [ ] Review login activity.
- [ ] Measure search activity.
- [ ] Identify queries that return no results.
- [ ] Rank popular keywords.
- [ ] Calculate asset reuse rates.
- [ ] Report campaign performance from connected channels.
- [ ] Measure engagement with share links.
- [ ] Measure engagement with brand portals.

### Operations & AI

- [ ] Measure approval turnaround time.
- [ ] Identify workflow bottlenecks.
- [ ] Report upcoming license expirations.
- [ ] Summarize brand rule violations.
- [ ] Measure metadata completeness.
- [ ] Estimate the storage cost of duplicate files.
- [ ] Track AI generation volume.
- [ ] Report AI generation costs.
- [ ] Measure AI processing time and failure rates.
- [ ] Calculate how often reviewers accept AI suggestions.
- [ ] Estimate production savings and show the assumptions.
- [ ] Build custom dashboards.
- [ ] Schedule report delivery.
- [ ] Export reports to CSV.
- [ ] Export reports to PDF.

## 34. Security & Compliance

These are proposed controls for evaluation. No certification or compliance determination is implied.

### Identity & Access

- [ ] Provide single sign-on.
- [ ] Support SAML identity providers.
- [ ] Support OpenID Connect (OIDC).
- [ ] Require multi-factor authentication by policy.
- [ ] Register and revoke passkeys.
- [ ] Provision and deprovision users through SCIM.
- [ ] Synchronize directory groups.
- [ ] Configure password policies.
- [ ] Review and terminate sessions.
- [ ] Manage authorized devices.
- [ ] Restrict access by IP allowlist.

### Data Protection & Oversight

- [ ] Encrypt stored assets and metadata.
- [ ] Encrypt transfers in transit.
- [ ] Support customer-managed encryption keys.
- [ ] Isolate each tenant’s data and requests.
- [ ] Record detailed audit events.
- [ ] Preserve a tamper-resistant audit history.
- [ ] Enforce data retention schedules.
- [ ] Preserve records subject to legal holds.
- [ ] Control the regions where data resides.
- [ ] Track privacy requests from intake to resolution.
- [ ] Flag potentially sensitive data for review.
- [ ] Scan incoming files for malware.
- [ ] Apply data loss prevention policies.
- [x] [Block original file downloads](../../internal/api/assets_test.go#L217) when disabled in library settings.
- [ ] Configure distinct download policies for individual groups.
- [ ] Control external sharing by policy.
- [ ] Restrict which AI providers may process assets.
- [ ] Keep selected AI workloads inside private infrastructure.
- [ ] Test backup recovery and disaster recovery procedures.
- [ ] Produce reports for compliance reviews.

## 35. Storage & Infrastructure

### Deployment & Storage

- [ ] Offer a cloud-hosted deployment.
- [x] Start the [self-hosted server](../../internal/commands/start.go) from the command line.
- [ ] Deploy on premises using an organization’s own infrastructure.
- [ ] Split workloads across local and cloud resources.
- [x] Configure [local Docker Compose](../../compose.brandprism.yaml#L7) for loopback access and password authentication.
- [x] Exercise [installation and upgrades with simulated Linux AMD64 and ARM64 Docker engines](../../scripts/test/brandprism-release.test.mjs#L288).
- [ ] Verify fresh installs on all supported host and CPU combinations.
- [ ] Deploy the service on Kubernetes.
- [x] Index original media from the [local filesystem](../../internal/photoprism/index.go).
- [ ] Connect network-attached storage (NAS).
- [ ] Store assets in S3-compatible object storage.
- [ ] Configure multiple storage backends.
- [ ] Enforce storage quotas.
- [ ] Move data between hot and cold storage.
- [ ] Apply storage lifecycle policies.
- [ ] Archive assets automatically.
- [ ] Deduplicate stored content while retaining references.

### Reliability & Scale

- [ ] Back up the metadata database.
- [x] Export [supported originals, sidecars and library metadata](../../internal/api/backup_archive.go#L43) in a [password-protected ZIP](../../internal/api/backup_library_test.go#L54).
- [x] Include [retained managed revisions](../../internal/api/backup_managed_test.go#L23) in the export.
- [x] Export [private brand, campaign and rights records on request](../../internal/api/backup_managed_test.go#L151) for manual recovery.
- [x] [Verify managed file digests, revision chains and brand relationships offline](setup.md#verify-managed-files-offline).
- [ ] Recover a library to a selected point in time.
- [ ] Verify file integrity against stored checksums.
- [ ] Queue background processing jobs.
- [ ] Accelerate supported workloads on GPUs.
- [ ] Process independent tasks in parallel.
- [ ] Retry failed jobs with configurable limits.
- [ ] Monitor service health.
- [ ] Review system logs.
- [ ] Inspect performance dashboards.
- [ ] Scale search indexing as the library grows.
- [ ] Store and query embeddings in a vector database.
- [ ] Export the full library with associated data.
- [ ] Migrate assets and metadata between systems.

## 36. Mobile & Desktop

- [ ] Validate responsive web layouts throughout the DAM.
- [ ] Install the library as a progressive web app.
- [ ] Provide an iOS app.
- [ ] Provide an Android app.
- [ ] Provide a macOS desktop app.
- [ ] Provide a Windows desktop app.
- [ ] Synchronize selected desktop folders.
- [ ] Browse assets in macOS Finder.
- [ ] Browse assets in Windows File Explorer.
- [ ] Mount the library as a virtual drive.
- [ ] Open selected assets offline.
- [ ] Make a whole collection available offline.
- [ ] Synchronize changes automatically after reconnecting.
- [ ] Upload assets from a mobile device.
- [ ] Capture media directly from a device camera.
- [ ] Review and approve work on mobile.
- [ ] Share assets from a mobile device.
- [ ] Receive push notifications.
- [ ] Scan QR codes to open shared content.
- [ ] Access the library through a browser extension.

## 37. User Experience & Customization

- [ ] Select a light theme.
- [ ] Select a dark theme.
- [ ] Follow the operating system’s theme.
- [ ] Create custom themes.
- [ ] Apply an organization’s own branding through white labeling.
- [ ] Configure custom dashboards.
- [ ] Customize navigation.
- [ ] Configure sidebar sections.
- [ ] Arrange widgets by dragging them.
- [ ] Personalize the home page.
- [ ] Find commands in a command palette.
- [ ] Run global searches from any page.
- [ ] Navigate the interface by keyboard.
- [ ] Use keyboard shortcuts for frequent actions.
- [ ] Save and restore layouts.
- [ ] Choose visible table columns.
- [ ] Check contrast, focus visibility and accessible controls across workflows.
- [ ] Verify screen reader support for core tasks.
- [x] Guide owners through [saving a kit and uploading a logo](../../frontend/tests/vitest/component/asset/library-setup.test.js#L56), [recording usage rights](../../frontend/tests/vitest/component/asset/library-setup.test.js#L194) and [confirming agent consent](../../frontend/tests/vitest/component/asset/library-setup.test.js#L218).
- [x] Reopen [Brand Setup](setup.md#brand-setup) from Settings and [choose the brand to check](../../frontend/tests/vitest/component/asset/library-setup.test.js#L155).
- [x] Track [setup progress and per-user dismissal](../../frontend/tests/vitest/component/asset/library-setup.test.js#L107) and hide agent setup when MCP is disabled.
- [x] Offer [interactive first-run choices](../../scripts/test/brandprism-release.test.mjs#L279) in the installer.
- [ ] Offer onboarding tutorials for other roles.
- [ ] Offer contextual help at the point of use.
- [ ] Read documentation inside the application.
- [ ] Reopen recently visited pages.
- [ ] Run common tasks through quick actions.
- [ ] Undo and redo supported edits.
- [ ] Save individual user preferences.

## 38. Advanced AI Features

These goals combine capabilities from the other sections. Each requires validation as a complete workflow.

- [ ] **Brand Memory** — Search approved brand references, guidelines and decisions within the active brand.
- [ ] **Brand Copilot** — Ask questions and authorize asset operations through conversation.
- [ ] **AI Creative Director** — Review creative work and explain suggested changes against the brand brief.
- [ ] **Brand Compliance Scanner** — Flag departures from approved logos, colors, typography and messaging.
- [ ] **Brand Asset Graph** — Trace originals and versions through campaigns, products and published placements.
- [ ] **AI Campaign Builder** — Draft a campaign brief, assemble candidate assets and generate variations.
- [ ] **Intelligent Asset Cleanup** — Recommend redundant, outdated or low-quality assets for review.
- [ ] **AI Brand Kit Generator** — Assemble a draft kit from existing company materials.
- [ ] **Website Brand Importer** — Extract draft brand references from authorized website content.
- [ ] **AI Asset Gap Analysis** — Compare campaign or product requirements with available materials.
- [ ] **AI Content Repurposing** — Adapt an approved source for several channels.
- [ ] **AI Design System Generator** — Draft design tokens, palettes and reusable components.
- [ ] **AI Rights Assistant** — Cite relevant license terms and send uncertain cases to a human reviewer.
- [ ] **AI Creative Performance** — Recommend creative approaches using connected campaign results.
- [ ] **Automated Rebranding** — Locate outdated elements and propose replacement versions for approval.
- [x] **AI Agent Access** — [Connect agents](setup.md#connect-an-agent) to one brand, retrieve approved materials, submit work and [check human review decisions](../../internal/api/mcp_files_test.go#L59).
- [ ] **Private AI Models** — Process sensitive assets with models hosted inside the organization’s environment.
- [ ] **Content Authenticity** — Preserve generation details, edit history, source references and content credentials.
