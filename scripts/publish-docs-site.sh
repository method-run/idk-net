#!/usr/bin/env sh
# 
# Run this from a clean copy of `main` to build the docs site and push 
# it to the `pages` branch:
#   npm run docs:publish
set -eu

sha=$(git rev-parse HEAD)
remote=$(git remote get-url origin)
# Codeberg's "view this commit" URL. GitHub uses /blob/<sha> instead.
source_url="${remote%.git}/src/commit/${sha}"

npm run docs:check
rm -rf _site
npx idk-plans site --out _site --source-url "$source_url"

cd _site
git init -q -b pages
git add -A
git -c user.name=idk-plans -c user.email=noreply@localhost commit -q -m "Docs site for ${sha}"
git push -q --force "$remote" HEAD:pages
echo "Published the docs site for ${sha} to the pages branch."
