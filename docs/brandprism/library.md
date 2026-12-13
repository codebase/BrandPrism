# Asset Library, AI & Metadata

Sections 1–12 cover how teams bring files into BrandPrism, find them and keep track of changes. A checked item links to evidence for the stated scope. An open item is proposed or still needs end-to-end validation. The PhotoPrism media index and BrandPrism’s general asset records are separate.

## 1. Digital Asset Library

### Organizing Assets

- [x] Browse indexed media in one [PhotoPrism library](../../design/library.jpg).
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

- [ ] Set custom thumbnails.
- [x] Browse a [grid of media cards](../../design/library.jpg).
- [x] Switch to list or mosaic view with the [view selector](../../frontend/tests/vitest/component/photo/toolbar.test.js).
- [x] Browse the [Masonry gallery](https://brandprism.app/library/browse?view=masonry) with [variable image layouts](../../frontend/tests/vitest/common/masonry.test.js).
- [ ] Adjust thumbnail size.
- [ ] Preview assets full screen.
- [ ] Compare selected assets side by side.
- [ ] Move items by dragging and dropping them.
- [ ] Select multiple assets.
- [ ] Apply actions to the selection in bulk.
- [ ] Archive assets and restore them to the library.
- [ ] Recover deleted assets from a recycle bin.
- [ ] Permanently delete assets with the appropriate permission.
- [ ] Use keyboard shortcuts for common library actions.

## 2. Supported Asset Types

These are target formats. Verify storage, in-browser preview, editing and conversion independently for each format. Record unsupported operations and any dependency on an external application. A design reference can point to the source document in another service.

### Visual Media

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
- [ ] Upload several files at once.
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
- [x] Generate thumbnails when indexing JPEGs in the [sample library](../../design/library.jpg).
- [ ] Generate thumbnails for other supported asset types.
- [ ] Create browser previews automatically.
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
- [ ] Find a specific logo or logo version.
- [ ] Filter by location.
- [ ] Filter by visible objects.
- [ ] Filter by campaign.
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

- [ ] Generate images from text prompts.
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
- [ ] Generate images in batches.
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
- [ ] Extract brand colors.
- [ ] Identify approved logos.
- [ ] Identify brand typography.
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

All assistant operations must respect the requesting user’s permissions.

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
- [ ] Edit metadata in bulk.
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
- [x] [Upload a new version](../../internal/api/assets_test.go) of an existing asset.
- [x] [Restore a previous version](../../internal/api/assets_test.go) as a new draft.
- [ ] Distinguish major and minor revisions.
- [ ] Attach comments to a specific version.
- [ ] Compare two versions.
- [ ] Highlight changes with a visual difference overlay.
- [ ] Compare before and after with a slider.
- [ ] Track approval status per revision.
- [ ] Set version-specific permissions.
- [ ] Assign version-specific metadata.
- [x] [Download a selected revision](../../internal/api/assets_download.go) with history permission.
- [ ] Lock a version against changes.
- [ ] Check files out for editing and back in on return.
- [ ] Designate a master asset.
- [ ] Preserve the original file.
- [ ] Track parent and child versions.
- [ ] Trace derived assets back to their sources.
- [ ] Branch creative variations.
- [x] [Number versions automatically](../../internal/api/assets_test.go).
- [ ] Roll back the active version.
- [ ] Pin a published version.
- [ ] Send automatic notifications when versions change.
- [ ] Maintain an audit history of version activity.

## 12. AI Provenance & Content Authenticity

The [version model](../../internal/entity/asset_version.go) includes fields for generation status, model name, prompt and source version. Each item below covers capturing and exposing the information through the workflow.

- [ ] Label AI-generated assets.
- [ ] Label AI-edited assets.
- [ ] Identify the original source asset.
- [ ] Link all parent assets.
- [ ] Record the generation prompt.
- [ ] Record the negative prompt.
- [ ] Record the model name.
- [ ] Record the model version.
- [ ] Record the AI provider.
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
- [ ] Verify file integrity cryptographically.
- [ ] Export provenance records.
- [ ] Configure AI disclosures.
- [ ] Show human approval status.
- [ ] Retain available information needed to reproduce generation.
