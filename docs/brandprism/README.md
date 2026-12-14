# BrandPrism Feature Roadmap

[Library and AI](library.md) · [Brand and workflow](workflows.md) · [Platform and integrations](platform.md) · [Setup guide](setup.md)

The 38 areas below cover current features and long-term ideas. **Checked** means the linked code or test demonstrates that specific behavior in the current source tree. **Open** means proposed or awaiting verification in BrandPrism. Some open capabilities may already exist in PhotoPrism.

**Build from [current source](setup.md#build-from-source) to try the agent workflow.** The pinned `v0.1.0-preview.1` installer has the earlier [catalog-wide, metadata-only DAM tools](setup.md#catalog-wide-metadata-access). The public demo has no MCP endpoint.

## What You Can Verify Today

1. [Save a brand kit](../../frontend/tests/vitest/component/asset/saved-brand-kits.test.js#L106) with colors, typography and guidelines. Create a campaign and choose an [eligible logo from the same brand](../../internal/api/brands_test.go#L103).
2. [Assign a managed file](../../frontend/tests/vitest/component/asset/managed-library.test.js#L879), record its terms and expiry, then [review the current version](../../internal/api/assets_test.go#L200). A brand filter organizes this shared library. Human access depends on role, ownership and review state.
3. In [Settings → Agents](setup.md#connect-an-agent), register a client for one brand. [Consent](../../frontend/tests/vitest/page/auth/consent.test.js#L88) covers the requested actions. A permitted agent can retrieve the identity, download approved materials and [submit new work for review](../../internal/api/mcp_files_test.go#L325).
4. [Check the decision](setup.md#check-a-review-decision) using the submission receipt. The agent can see [only feedback deliberately shared with it](../../internal/api/mcp_files_test.go#L430). Ask before revising and check that the agent still has permission.

Use the optional [Grid helper](grid.md) to send a single choice or [submit a complete set](grid.md#send-all-options-for-review). Reviewers can [compare options](grid.md#compare-the-saved-images) and make individual decisions. The [offline tests](../../scripts/test/brandprism-grid.test.mjs#L39) use simulated provider responses.

## Delivery Sequence

| Stage | What we want a team to be able to do | Evidence to collect |
| --- | --- | --- |
| 1. Library | Find an indexed file and follow it to its DAM record, original and revisions. | Import the same file twice, restore an earlier version and verify the original hash. |
| 2. Discovery | Combine tags, OCR, visual similarity and text search. | Use a labeled sample collection to check relevance and access boundaries. |
| 3. Brands | Find the current logo and guidelines for a specific brand. | Compare the library and brand kit with two brands and separate user groups. |
| 4. Review | Approve a version for a partner with time-limited rights. | Check draft visibility, rejection, reapproval, revocation and expiry. |
| 5. Creation | Produce a variation without changing the approved original. | Reopen the result and trace its parent, provider, model, prompt and reviewer. |
| 6. Brand intelligence | Ask about a brand rule and review a suggested correction. | Verify citations and require confirmation for changes. |
| 7. Distribution | Publish approved versions to channels, integrations and authorized agents. | Replace or withdraw an asset and check every delivery path. |
| 8. Operations | Measure reuse, storage, AI costs and workflow delays. | Reconcile reports against a known set of events and exercise backup recovery. |

These stages describe broader milestones. Indexed files can seed [managed versions](setup.md#versions-and-storage). Per-brand human membership and tenant isolation remain open. Use isolated sample data when evaluating the source build.

## All Feature Areas

### Library, AI and Metadata

- [1. Digital Asset Library](library.md#1-digital-asset-library)
- [2. Supported Asset Types](library.md#2-supported-asset-types)
- [3. Upload & Import](library.md#3-upload--import)
- [4. AI-Powered Search](library.md#4-ai-powered-search)
- [5. AI Automatic Tagging & Metadata](library.md#5-ai-automatic-tagging--metadata)
- [6. AI Creative Studio](library.md#6-ai-creative-studio)
- [7. AI Brand Intelligence](library.md#7-ai-brand-intelligence)
- [8. AI Assistant](library.md#8-ai-assistant)
- [9. AI Library Maintenance](library.md#9-ai-library-maintenance)
- [10. Metadata Management](library.md#10-metadata-management)
- [11. Version Control](library.md#11-version-control)
- [12. AI Provenance & Content Authenticity](library.md#12-ai-provenance--content-authenticity)

### Brand, Collaboration and Distribution

- [13. Multi-Brand Management](workflows.md#13-multi-brand-management)
- [14. Brand Guidelines](workflows.md#14-brand-guidelines)
- [15. Public & Private Brand Portals](workflows.md#15-public--private-brand-portals)
- [16. User & Permission Management](workflows.md#16-user--permission-management)
- [17. Approval Workflows](workflows.md#17-approval-workflows)
- [18. Creative Proofing](workflows.md#18-creative-proofing)
- [19. Project & Campaign Management](workflows.md#19-project--campaign-management)
- [20. Notifications & Activity](workflows.md#20-notifications--activity)
- [21. Smart Downloads & Renditions](workflows.md#21-smart-downloads--renditions)
- [22. Sharing & Distribution](workflows.md#22-sharing--distribution)
- [23. Dynamic Asset Delivery & CDN](workflows.md#23-dynamic-asset-delivery--cdn)
- [24. Digital Rights Management](workflows.md#24-digital-rights-management)

### Media, Integrations and Platform

- [25. Video Management](platform.md#25-video-management)
- [26. Audio Management](platform.md#26-audio-management)
- [27. Dynamic Templates & Creative Editor](platform.md#27-dynamic-templates--creative-editor)
- [28. Product Information & E-Commerce](platform.md#28-product-information--e-commerce)
- [29. Localization & Translation](platform.md#29-localization--translation)
- [30. Workflow Automation](platform.md#30-workflow-automation)
- [31. Integrations](platform.md#31-integrations)
- [32. Developer Platform & MCP](platform.md#32-developer-platform--mcp)
- [33. Analytics & Reporting](platform.md#33-analytics--reporting)
- [34. Security & Compliance](platform.md#34-security--compliance)
- [35. Storage & Infrastructure](platform.md#35-storage--infrastructure)
- [36. Mobile & Desktop](platform.md#36-mobile--desktop)
- [37. User Experience & Customization](platform.md#37-user-experience--customization)
- [38. Advanced AI Features](platform.md#38-advanced-ai-features)

## Updating the Checklist

Keep section numbers stable. Use one task per observable outcome. Track each provider separately. When you verify a capability, link the checked item to a test or a reproducible example.
