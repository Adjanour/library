#!/bin/sh
# Trim non-essential CEF runtime files from the desktop bundle.
#
# - locales/: ~220 .pak files (55 locales x gender variants, ~50MB).
#   CEF falls back to en-US when a locale is missing, and the app UI
#   is English-only today, so keep only the English variants.
# - libvk_swiftshader.so: the Vulkan *software* renderer fallback.
#   Real desktops use hardware Vulkan (libvulkan loader stays) or GL
#   (libGLESv2 stays, which is itself SwiftShader-based); the Vulkan
#   software driver is only used when neither is available.
#
# No-ops for any missing piece (other platforms' bundle layouts differ).
set -eu

bundle="${1:-../dist/app}"

if [ -d "$bundle/locales" ]; then
  find "$bundle/locales" -name '*.pak' ! -name 'en-US.pak' ! -name 'en-GB.pak' -delete
fi

rm -f "$bundle/libvk_swiftshader.so" "$bundle/vk_swiftshader_icd.json"
