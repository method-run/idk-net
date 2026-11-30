#!/usr/bin/env sh
# 
# Run this from a clean copy of `main` to build the docs site and push 
# it to the `pages` branch:
#   npm run docs:publish
set -eu

sha=$(git rev-parse HEAD)
remote=$(git remote get-url origin)

# Turn an SSH address like git@github.com:owner/repo.git into the web address
# that the "view source" links on the site need.
web=$(printf '%s' "$remote" | sed -E 's#^git@([^:]+):#https://\1/#; s#\.git$##')

# GitHub links a file at a commit with /blob/<sha>; Codeberg (Forgejo) with /src/commit/<sha>.
case "$web" in
  *github.com*) source_url="${web}/blob/${sha}" ;;
  *) source_url="${web}/src/commit/${sha}" ;;
esac

npm run docs:check
rm -rf _site
npx idk-plans site --out _site --source-url "$source_url"

cd _site
# GitHub Pages skips files and folders that start with an underscore unless this file exists.
touch .nojekyll
git init -q -b pages
git add -A
git -c user.name=idk-plans -c user.email=noreply@localhost commit -q -m "Docs site for ${sha}"
git push -q --force "$remote" HEAD:pages
echo "Published the docs site for ${sha} to the pages branch of ${web}."
