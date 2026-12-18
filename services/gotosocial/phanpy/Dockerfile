# Phanpy, a web client for GoToSocial, as static files. Phanpy ships no container image,
# so this builds one from a pinned release, checked against its hash.
FROM docker.io/library/alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f AS fetch

ARG PHANPY_VERSION=2026.11.30.d173716
ARG PHANPY_SHA256=72889f34bb6a49d0ba586799174a4679351fb5be45b07a437f2e0b7e09c497a4

RUN wget -q -O /phanpy.zip "https://github.com/cheeaun/phanpy/releases/download/${PHANPY_VERSION}/phanpy-dist.zip" \
  && echo "${PHANPY_SHA256}  /phanpy.zip" | sha256sum -c - \
  && mkdir /site \
  && unzip -q /phanpy.zip -d /site

# Runs as a user with no privileges, and listens on 8080.
FROM docker.io/nginxinc/nginx-unprivileged:1.29-alpine@sha256:0c79d56aee561a1d81c63f00eee5fb5fe29279560cdc55e91425133104c7fbe6

COPY --from=fetch /site /usr/share/nginx/html
