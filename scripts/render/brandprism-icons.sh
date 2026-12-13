#!/usr/bin/env bash

# Rebuild the default BrandPrism icons from logo.svg using librsvg and ImageMagick.
set -euo pipefail
cd "$(dirname "$0")/../.."
icons=assets/static/icons

for tool in rsvg-convert magick; do
  command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
done

bash scripts/render/svg-icon.sh logo

# Inset the original artwork 10% on a white square. iOS applies its own corner mask.
{
  echo '<!-- Generated from logo.svg by scripts/render/brandprism-icons.sh -->'
  echo '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
  echo '  <rect width="100" height="100" fill="white"/>'
  sed 's/^<svg /<svg x="10" y="10" width="80" height="80" /;s/^/  /' "$icons/logo.svg"
  echo '</svg>'
} > "$icons/logo.touch.svg"

bash scripts/render/touch-icon.sh logo
bash scripts/render/maskable-icon.sh logo
magick "$icons"/logo/{256,128,64,48,32,16}.png -strip -depth 8 -type TrueColorAlpha assets/static/img/favicon.ico
