#!/bin/bash
# Regenerates the SI app scenes on the website (assets/scenes/*) from the SI Portal's own components.
# Needs the portal repo beside this one (../solaire-auth). Run from the site repo: bash scripts/scenes/build.sh
# Then paste each out/*.html into its page's .si-scene block (the pages hold the markup inline).
set -e
cd "$(dirname "$0")"
PORTAL="$(cd ../../../solaire-auth && pwd)"
[ -d node_modules ] || npm i --no-save react@18.3.1 react-dom@18.3.1 esbuild@0.24 tailwindcss@3.4.17
mkdir -p out
sed "s#PORTAL/src#$PORTAL/src#g" render.tsx > .render.tsx
NODE_PATH="$PWD/node_modules" npx esbuild .render.tsx --bundle --platform=node --jsx=automatic --outfile=.render.cjs --log-level=warning
node .render.cjs
cat > .tw.config.cjs <<CFG
const base = require('$PORTAL/tailwind.config.js');
module.exports = { ...base, content: ['./out/*.html'], important: '.si-scene', corePlugins: { ...(base.corePlugins||{}), preflight: false } };
CFG
printf '@tailwind utilities;\n' > .in.css
npx tailwindcss -c .tw.config.cjs -i .in.css -o out/tailwind.css --minify
echo "Done: out/*.html and out/tailwind.css (the utilities block in assets/scenes/scenes.css)"
