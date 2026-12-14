# Asset Library, AI & Metadata

Sections 1–12 cover how teams bring files into BrandPrism, find them and keep track of changes. A checked item links to evidence for the stated scope. An open item is proposed or still needs end-to-end validation. The PhotoPrism media index and BrandPrism’s managed files are separate. These checks describe [current source](setup.md#build-from-source). The pinned `v0.1.0-preview.1` installer supports only the [earlier metadata-only DAM tools](setup.md#catalog-wide-metadata-access) over MCP.

## 1. Digital Asset Library

### Organizing Assets

- [x] Browse [indexed media](../../frontend/src/page/photos.vue) in one library.
- [ ] Extend the central repository to every managed asset type.
- [ ] Nest folders without an application-defined depth limit.
- [ ] Organize assets in collections and subcollections.
- [ ] Update smart collections automatically when assets match saved rules.
- [ ] Place one file in multiple virtual folders without duplicating its contents.
- [ ] Mark assets as favorites.
- [ ] Bookmark assets for later.
- [ ] Revisit recently viewed assets.
- [ ] Browse recent uploads.
- [ ] Browse recently modified assets.
- [ ] Pin assets and folders.
- [ ] Rate assets.
- [ ] Link assets with explicit relationships.
- [ ] Explore related assets.
- [ ] Bundle related files into a package.

### Viewing & Managing Files

- [x] Show [small previews in Managed Files](../../frontend/src/component/asset/managed-thumbnail.vue) as rows enter view. The [server checks download rights](../../internal/api/assets_test.go#L415) for the current version and returns a thumbnail for supported images. Other files keep their type icon.
- [ ] Set custom thumbnails.
- [x] Browse a [grid of media cards](../../frontend/src/page/photos.vue#L88).
- [x] Switch to list or mosaic view with the [view selector](../../frontend/tests/vitest/component/photo/toolbar.test.js).
- [x] Browse a [Masonry gallery](../../frontend/src/page/photos.vue#L62) with [variable image layouts](../../frontend/tests/vitest/common/masonry.test.js).
- [x] Choose a [variation from a photo stack](../../frontend/tests/vitest/component/asset/static-demo.test.js#L127) before opening the viewer.
- [ ] Adjust thumbnail size.
- [ ] Preview assets full screen.
- [ ] Compare selected assets side by side.
- [ ] Move items by dragging and dropping them.
- [x] [Select multiple managed files and merge tags](../../frontend/tests/vitest/component/asset/managed-library.test.js#L900).
- [ ] Apply other actions such as moving or archiving to the selection in bulk.
- [ ] Archive assets and restore them to the library.
- [ ] Recover deleted assets from a recycle bin.
- [ ] Permanently delete assets with the appropriate permission.
- [ ] Use keyboard shortcuts for common library actions.

## 2. Supported Asset Types

These are target formats. Verify storage, in-browser preview, editing and conversion independently for each format. Record unsupported operations and any dependency on an external application. A design reference can point to the source document in another service.

### Visual Media

- [x] Offer [on-demand previews with Fit and Actual Size](setup.md#check-the-artwork-and-its-sources) for downloadable JPEG, PNG, WebP and GIF files up to 32 MiB.
- [ ] Manage raster images in JPG, PNG, WebP, AVIF, HEIC, TIFF and camera RAW formats.
- [ ] Manage vectors in SVG, EPS and Adobe Illustrator (AI) formats.
- [ ] Manage layered design files in PSD, PSB, INDD and Sketch formats.
- [ ] Track Figma design references.
- [ ] Manage videos in MP4, MOV, AVI, WebM and MXF containers.
- [ ] Manage audio in MP3, WAV, AAC and FLAC formats.
- [ ] Manage 3D assets in GLB, GLTF, OBJ, FBX and USDZ formats.
- [ ] Manage animated GIF, Lottie and animated WebP files.

### Documents & Brand Resources

- [ ] Manage PDF, DOCX, TXT and Markdown documents.
- [ ] Manage PPTX and Keynote presentations.
- [ ] Manage XLSX and CSV spreadsheets.
- [ ] Manage TTF, OTF, WOFF and WOFF2 fonts.
- [ ] Manage ZIP, TAR and RAR archives.
- [ ] Catalog HTML, email templates and advertisements.
- [ ] Catalog prompts, AI-generated assets, generation workflows and model references.
- [ ] Catalog logos, color palettes, typography and brand guidelines.
- [ ] Catalog URLs, screenshots, embeds and website captures.

## 3. Upload & Import

### Upload Methods

- [ ] Drag files into the library to upload them.
- [x] [Upload several files](../../frontend/tests/vitest/component/asset/managed-library.test.js#L487) and retain successful uploads when one fails.
- [x] [Copy an indexed original into a managed revision](../../internal/api/assets_test.go#L473) that survives changes to the indexed file.
- [x] Open [an existing linked record](../../frontend/tests/vitest/component/asset/managed-library.test.js#L470) instead of creating another copy.
- [ ] Upload entire folders and preserve their hierarchy.
- [ ] Support large file transfers.
- [ ] Resume interrupted uploads.
- [ ] Continue uploads in the background.
- [ ] Display progress for each transfer.
- [ ] Paste content from the clipboard.
- [ ] Import a file from a URL.
- [ ] Import assets from cloud storage.
- [ ] Import files from network drives.
- [ ] Ingest files over FTP.
- [ ] Ingest files over SFTP.
- [ ] Transfer files over WebDAV.
- [ ] Upload directly from a mobile camera.
- [ ] Receive assets by email.
- [ ] Request files through external upload links.
- [ ] Accept vendor submissions through dedicated portals.
- [ ] Watch folders for incoming files.
- [ ] Run imports on a schedule.

### Processing & Migration

- [ ] Extract ZIP contents automatically.
- [ ] Identify duplicates during upload.
- [ ] Apply automatic file naming rules.
- [ ] Require specified metadata before completing an upload.
- [ ] Apply reusable upload templates.
- [ ] Validate incoming files.
- [ ] Scan incoming content for malware.
- [ ] Create and verify browser previews automatically across supported asset types.
- [ ] Start configured AI processing after ingestion.
- [ ] Migrate existing libraries in bulk.

## 4. AI-Powered Search

### Query Methods

- [ ] Interpret natural-language search requests.
- [ ] Match concepts by semantic meaning.
- [ ] Find visually similar assets.
- [ ] Reverse-search an image to locate matching originals or copies.
- [ ] Upload an image as a search query.
- [ ] Select part of an image to search for that detail.
- [ ] Find images from text descriptions.
- [ ] Use a library image as an image-to-image query.
- [ ] Retrieve results across media types.
- [ ] Search the text of PDFs.
- [ ] Search slide content in presentations.
- [ ] Search text visible in images.
- [ ] Jump to spoken words in a video.
- [ ] Find specific video scenes.

### Filters

- [x] Filter indexed media by [dominant color and media type](../../frontend/tests/vitest/component/asset/library-header.test.js).
- [ ] Match a palette of several colors.
- [ ] Filter by composition, including room for copy.
- [ ] Filter by mood.
- [ ] Filter by visual style.
- [ ] Find a product across assets.
- [x] Retrieve [the brand’s designated logo](../../internal/mcp/tool_brands.go#L198) through MCP when eligible.
- [ ] Search across historical logo versions.
- [ ] Filter by location.
- [ ] Filter by visible objects.
- [x] [Combine keywords, brand and campaign](../../internal/api/assets_test.go#L193) in a managed asset search.
- [ ] Filter by verified usage rights, including territory and date.

### Search Experience

- [ ] Search across languages.
- [ ] Tolerate spelling mistakes.
- [ ] Recognize synonyms.
- [ ] Suggest completions as the user types.
- [ ] Refine a previous query in conversation.
- [ ] Personalize result ranking.
- [ ] Save a search for reuse.
- [ ] Revisit search history.
- [ ] Exclude matches with negative filters.
- [ ] Combine keyword matches and vector similarity.
- [ ] Explain why a result matched.

Example queries include “Which transparent logo is the latest approved version?”, “Show warm outdoor shots with space on the left for copy”, “Find our old logo in video”, “Which images are cleared for commercial use in Europe next year?” and “Find a similar image with a darker background.”

## 5. AI Automatic Tagging & Metadata

### Description & Recognition

- [ ] Generate image descriptions.
- [ ] Propose descriptive titles.
- [ ] Suggest filenames based on content.
- [ ] Extract relevant keywords.
- [ ] Detect individual objects.
- [ ] Classify scenes.
- [ ] Identify products.
- [ ] Recognize logos.
- [ ] Identify brands.
- [ ] Extract printed text with OCR.
- [ ] Read handwriting.
- [ ] Classify documents by type.
- [ ] Summarize documents.
- [ ] Extract the dominant color.
- [ ] Generate a color palette.
- [ ] Classify visual styles.
- [ ] Classify mood and sentiment.
- [ ] Distinguish indoor and outdoor scenes.
- [ ] Analyze composition.
- [ ] Detect the content language.
- [ ] Identify geographic landmarks.
- [ ] Group faces only where consent permits.

### Enrichment & Review

- [ ] Draft accessible alternative text.
- [ ] Draft descriptions for search engines.
- [ ] Draft social media descriptions.
- [ ] Assign categories automatically.
- [ ] Configure custom AI tagging rules.
- [ ] Classify assets using industry-specific categories.
- [ ] Show confidence scores for suggestions.
- [ ] Let reviewers accept, correct or decline suggestions.
- [ ] Use corrections to improve subsequent suggestions.
- [ ] Enrich metadata across a batch of assets.
- [ ] Generate metadata in multiple languages.

## 6. AI Creative Studio

### Image Generation

The optional [AI Power Grid helper](grid.md) runs separately from the app. The checks below use simulated provider responses. They establish request and review behavior only. A real request requires a separate key, explicit authorization and a cost ceiling.

- [x] Prepare [one batch request for four options](../../scripts/test/brandprism-grid.test.mjs#L39) with a cost ceiling and no fixed seed.
- [x] [Look up an interrupted request](../../scripts/test/brandprism-grid.test.mjs#L69) by client reference without resending it.
- [x] [Verify the chosen file and submit it for review](../../scripts/test/brandprism-grid.test.mjs#L52) while keeping other candidates local.
- [x] Send [two to four saved options](grid.md#send-all-options-for-review) to separate reviews and [resume interrupted submissions](../../scripts/test/brandprism-grid.test.mjs#L295) without repeating uncertain sends.
- [x] [Compare accessible images](../../frontend/tests/vitest/component/asset/review-options.test.js), enlarge one and navigate with the keyboard. [Review access](../../internal/api/assets_test.go#L509) is checked per file and revision.
- [ ] Generate images from text prompts inside BrandPrism.
- [ ] Transform an existing image with a prompt.
- [ ] Guide generation with a reference image.
- [ ] Combine multiple references.
- [ ] Apply the selected brand’s visual identity.
- [ ] Generate product photography.
- [ ] Generate lifestyle photography.
- [ ] Generate backgrounds.
- [ ] Create illustrations.
- [ ] Create icons.
- [ ] Create patterns.
- [ ] Create textures.
- [ ] Generate advertising creative.
- [ ] Create social graphics.
- [ ] Generate mockups.
- [ ] Generate several variations of one concept.
- [ ] Start a paid generation batch inside the app and track its progress.
- [ ] Improve a draft prompt.
- [ ] Set negative prompts on supported models.
- [ ] Set the seed on supported models.
- [ ] Select an aspect ratio.
- [ ] Adjust output quality.
- [ ] Review generation history.
- [ ] Save favorite prompts.
- [ ] Reuse generation presets.
- [ ] Save every generated output as a tracked asset or version.

### Image Editing

- [ ] Remove the background.
- [ ] Replace the background.
- [ ] Remove a selected object.
- [ ] Insert an object into a scene.
- [ ] Fill a selected area with generated content.
- [ ] Expand an image to a target canvas size.
- [ ] Inpaint a masked region.
- [ ] Outpaint beyond the original frame.
- [ ] Upscale an image.
- [ ] Restore damaged images.
- [ ] Reduce image noise.
- [ ] Reduce blur.
- [ ] Correct colors automatically.
- [ ] Adjust lighting.
- [ ] Generate shadows.
- [ ] Generate reflections.
- [ ] Correct perspective.
- [ ] Recolor a product.
- [ ] Isolate a subject.
- [ ] Create masks automatically.
- [ ] Crop around the most relevant subject.
- [ ] Remove embedded text.
- [ ] Replace embedded text.
- [ ] Translate text within images.
- [ ] Transfer visual style between images.
- [ ] Convert a raster image to a vector.
- [ ] Export a transparent PNG.

### Models, Privacy & Costs

- [ ] Connect multiple AI providers.
- [ ] Allow customers to supply their own provider API keys.
- [ ] Run models locally.
- [ ] Connect to private inference servers.
- [ ] Select a model for each task.
- [ ] Configure fallback providers.
- [ ] Estimate cost before generation.
- [ ] Track generation credits.
- [ ] Enforce AI usage limits.
- [ ] Set a budget per user.
- [ ] Set a budget per brand.
- [ ] Compare model performance.
- [ ] Configure data retention for AI processing.

## 7. AI Brand Intelligence

### Brand Knowledge

- [ ] Learn from approved brand assets.
- [x] Retrieve a [saved identity](../../internal/mcp/tool_brands.go#L82) with colors, typography, guidelines and an eligible logo through MCP.
- [ ] Extract colors from reference assets.
- [ ] Recognize approved logos in artwork.
- [ ] Identify typography from samples.
- [ ] Infer the brand’s visual style.
- [ ] Capture the brand’s personality.
- [ ] Capture the brand’s tone of voice.
- [ ] Account for target audiences.
- [ ] Store approved terminology.
- [ ] Store prohibited terminology.
- [ ] Interpret brand guidelines.
- [ ] Maintain a searchable knowledge base for each brand.
- [ ] Save brand-specific generation presets.
- [ ] Maintain a prompt library per brand.
- [ ] Recommend creative choices for the selected brand.
- [ ] Isolate each brand’s AI context.

### Compliance Review

- [ ] Score overall brand consistency.
- [ ] Score visual identity separately.
- [ ] Score brand voice separately.
- [ ] Flag outdated branding.
- [ ] Identify incorrect logos.
- [ ] Flag colors outside the approved palette.
- [ ] Identify incorrect fonts.
- [ ] Detect distorted logos.
- [ ] Check required clear space around a logo.
- [ ] Detect unauthorized logo changes.
- [ ] Flag missing required disclaimers.
- [ ] Suggest specific corrections for each issue.
- [ ] Draft brand guidelines for human review.
- [ ] Compare new content against approved references.

For example, a review could flag a retired logo, show how a blue differs from the approved swatch and identify a missing disclaimer. The reviewer could then replace the logo, correct the color and add the disclaimer before submitting the revision.

## 8. AI Assistant

All assistant operations must respect the requesting user’s permissions. [External agents connected over MCP](platform.md#mcp-tools) can use the current tools. The conversational interface below is a future goal.

### Discovery & Analysis

- [ ] Discuss the asset library in a conversation.
- [ ] Ask questions about a particular brand.
- [ ] Find assets conversationally.
- [ ] Summarize a collection.
- [ ] Summarize a document.
- [ ] Compare versions of an asset.
- [ ] Recommend relevant assets.
- [ ] Answer questions about brand guidelines.
- [ ] Identify missing assets.
- [ ] Identify expired assets.
- [ ] Identify redundant assets.
- [ ] Generate reports.
- [ ] Explain usage restrictions using the applicable records.
- [ ] Recommend content for specific audiences.
- [ ] Cite the source assets and documents for each answer.

### Actions & Drafts

- [x] [Submit work for human review](../../internal/api/mcp_files_test.go#L325) through an authorized external agent.
- [x] [Check the current submission receipt](../../scripts/test/brandprism-mcp.test.mjs#L102) without acting on feedback. A revision needs a separate request.
- [ ] Build a collection from a request.
- [ ] Organize folders.
- [ ] Suggest metadata for selected assets.
- [ ] Request confirmation before bulk edits.
- [ ] Propose campaign ideas.
- [ ] Draft creative briefs.
- [ ] Write marketing copy.
- [ ] Draft social captions.
- [ ] Assemble presentations from approved assets.
- [ ] Preview proposed changes before execution.
- [ ] Undo supported assistant actions.

Example tasks include assembling a press kit from approved assets, grouping last week’s uploads by product and campaign, locating retired logos in use and collecting approved holiday campaign materials.

## 9. AI Library Maintenance

### Duplicates & Originals

- [ ] Detect exact duplicate files.
- [ ] Detect near-duplicates.
- [ ] Match images by perceptual similarity.
- [ ] Cluster visually similar images.
- [ ] Recognize resized copies.
- [ ] Recognize cropped copies.
- [ ] Recognize edited copies.
- [ ] Detect duplicate video content.
- [ ] Identify the highest-quality original.
- [ ] Suggest duplicate merges for review.

### Quality & Organization

- [ ] Flag blurry images.
- [ ] Flag low-resolution images.
- [ ] Flag overexposed images.
- [ ] Flag underexposed images.
- [ ] Detect corrupt files.
- [ ] Identify missing metadata.
- [ ] Identify incorrect categories.
- [ ] Flag inconsistent filenames.
- [ ] Find unused assets.
- [ ] Find outdated assets.
- [ ] Recommend assets for archiving.
- [ ] Propose ways to organize collections.
- [ ] Flag conflicting metadata.
- [ ] Detect potentially sensitive information.
- [ ] Generate library health reports automatically.
- [ ] Recommend storage optimizations.

## 10. Metadata Management

### Schemas & Fields

- [ ] Define custom metadata fields.
- [ ] Configure metadata schemas.
- [ ] Apply reusable metadata templates.
- [ ] Mark fields as required.
- [ ] Show fields conditionally.
- [ ] Configure dropdown fields.
- [ ] Configure multiple-choice fields with multiple selections.
- [ ] Capture dates.
- [ ] Capture numeric values.
- [ ] Capture URLs.
- [ ] Capture monetary amounts and currencies.
- [ ] Define custom validation rules.
- [ ] Create hierarchical taxonomies.
- [ ] Maintain controlled vocabularies.
- [ ] Organize keywords into hierarchies.
- [ ] Map synonyms and aliases to preferred terms.

### Editing & Exchange

- [ ] Inherit metadata from parent records.
- [ ] Set folder-level defaults.
- [ ] Set brand-level defaults.
- [x] [Apply only changed metadata fields](../../frontend/tests/vitest/component/asset/managed-library.test.js#L900) across selected managed files.
- [ ] Import metadata.
- [ ] Export metadata.
- [ ] Map CSV columns to fields.
- [ ] Read EXIF metadata.
- [ ] Read IPTC metadata.
- [ ] Read XMP metadata.
- [ ] Write metadata into supported files.
- [ ] Store metadata in sidecar files.
- [ ] Track changes to metadata by version.
- [ ] Restrict access to metadata by permission.
- [ ] Score metadata completeness.

## 11. Version Control

The [asset lifecycle test](../../internal/entity/asset_test.go) exercises version lookup and soft deletion in the database. The [managed workflow tests](../../internal/api/assets_test.go) cover uploads, approval, replacement, restore and explicit overwrite.

- [ ] Retain full version history without an application-defined revision limit.
- [x] Keep [version history enabled by default](../../internal/config/customize/feature.go#L40) with [a switch in Settings](../../frontend/src/page/settings/content.vue#L10).
- [x] Require [explicit overwrite confirmation](../../frontend/tests/vitest/component/asset/managed-library.test.js#L780) when versioning is off.
- [x] [Upload a new version and reject stale replacements](../../internal/api/assets_test.go#L220).
- [x] [Restore a previous version](../../internal/api/assets_test.go#L227) as a new draft with a reference to its source revision.
- [ ] Distinguish major and minor revisions.
- [x] Attach [a change note to a revision](../../internal/api/assets_test.go#L200) when submitting for review.
- [ ] Compare two versions.
- [ ] Highlight changes with a visual difference overlay.
- [ ] Compare before and after with a slider.
- [x] Record [review events with revision numbers](../../internal/api/assets.go#L356).
- [ ] Browse the approval status of every historical revision.
- [ ] Set version-specific permissions.
- [ ] Assign version-specific metadata.
- [x] [Download a selected revision](../../internal/api/assets_download.go) with history permission.
- [ ] Lock a version against changes.
- [ ] Check files out for editing and back in on return.
- [ ] Designate a master asset.
- [x] [Preserve the prior bytes](../../internal/api/assets_test.go#L220) when uploading a revision with versioning enabled.
- [ ] Browse a full parent and child version tree.
- [ ] Trace derived assets back to their sources.
- [ ] Branch creative variations.
- [x] [Number versions automatically](../../internal/api/assets_test.go).
- [ ] Switch the active revision without creating a new draft.
- [ ] Pin a published version.
- [ ] Send automatic notifications when versions change.
- [x] Show [version activity and notes](../../frontend/src/component/asset/managed-inspector.vue#L162) to users with access to file history.
- [ ] Protect audit records from modification.

## 12. AI Provenance & Content Authenticity

The [version model](../../internal/entity/asset_version.go) includes fields for generation status, model name, prompt and source version. Each item below covers capturing and exposing the information through the workflow.

- [x] [Display AI-generated labels by revision](../../frontend/tests/vitest/component/asset/managed-library.test.js#L498) when declared. These labels rely on submitted metadata.
- [ ] Label AI-edited assets.
- [x] Show [agent-declared sources by exact revision](../../internal/api/asset_sources.go) and flag changed or unavailable inputs to reviewers.
- [ ] Identify the original source asset independently of an agent’s declaration.
- [ ] Link all parent assets.
- [ ] Record the generation prompt.
- [ ] Record the negative prompt.
- [x] Record a supplied [model name on an agent submission](../../internal/api/mcp_files.go#L132).
- [ ] Record the model version.
- [x] Include the [Grid provider in the submitted model label](../../scripts/test/brandprism-grid.test.mjs#L52).
- [ ] Track the provider in a separate, verified field.
- [ ] Preserve generation parameters.
- [ ] Record the seed when available.
- [ ] Link reference images.
- [ ] Preserve editing history.
- [ ] Record the generation timestamp.
- [ ] Identify the creator.
- [ ] Record generation cost.
- [ ] Record commercial usage information.
- [ ] Record consent for training separately from usage rights.
- [ ] Support Content Credentials and C2PA manifests.
- [x] Check [chunk offsets and the final SHA-256 digest](../../scripts/test/brandprism-mcp.test.mjs#L49) when downloading with the MCP helper.
- [ ] Verify integrity across the full asset lifecycle.
- [ ] Export provenance records.
- [ ] Configure AI disclosures.
- [ ] Show human approval status.
- [ ] Retain available information needed to reproduce generation.
