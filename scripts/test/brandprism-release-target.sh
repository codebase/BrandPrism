#!/bin/sh
# Upload only to an unpublished draft bound to the exact source of this build.
set -eu
: "${RELEASE:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_SHA:?}"
test "$GITHUB_REPOSITORY" = codebase/BrandPrism
printf '%s\n' "$RELEASE" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-preview\.[0-9]+)?$'
draft=$(gh release view "$RELEASE" -R "$GITHUB_REPOSITORY" --json tagName,targetCommitish,isDraft)
printf '%s\n' "$draft" | jq -e --arg tag "$RELEASE" --arg commit "$GITHUB_SHA" \
  '.isDraft and .tagName == $tag and .targetCommitish == $commit' >/dev/null
# A pre-existing tag would override targetCommitish when the draft is published.
refs=$(gh api "repos/$GITHUB_REPOSITORY/git/matching-refs/tags/$RELEASE")
printf '%s\n' "$refs" | jq -e --arg ref "refs/tags/$RELEASE" 'type == "array" and all(.[]; .ref != $ref)' >/dev/null
