# Stage 1: Build the React application
FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS builder

WORKDIR /app

COPY package*.json ./

RUN npm ci

COPY . .

# Vite only, not the full `npm run build`: this image is dev-only and only
# ever uses the compiled dist/ output, so `tsc -b` type-checking here just
# checks the same source a second time for nothing the image needs — and it
# took about 5 minutes inside Docker on Windows. The real type check stays in
# the local `npm run build` and in `npm run deploy`.
RUN npx vite build

# Stage 2: Setup PHP-Apache to run backend and serve frontend
FROM php:8.4-apache@sha256:1811802e779f3f1926156ff8d1b299437cc161cd8272c2db0144bb79273fcff9

# Use the docker-php-extension-installer to easily and robustly install PHP extensions.
# Pinned to a released version and digest from its official image: the previous
# `releases/latest/download/...` URL ran whatever script was current at build time as
# root, with no version or checksum, so a swapped release asset would have executed
# arbitrary commands inside every image build.
COPY --from=mlocati/php-extension-installer:2.12.0@sha256:1afade3e29cfc97362cf5885e5ac333bf2faab1146cb28ebbb59b17e68f87e88 /usr/bin/install-php-extensions /usr/local/bin/

RUN chmod +x /usr/local/bin/install-php-extensions && \
    install-php-extensions pdo_mysql zip gd && \
    apt-get update && \
    apt-get upgrade -y && \
    apt-get install -y --no-install-recommends python3 ca-certificates curl fonts-dejavu-core libstdc++6 && \
    rm -rf /var/lib/apt/lists/*

# Copy Node 24 from Stage 1 (Debian Trixie, matching php:8.4-apache glibc) instead of
# installing Debian's EOL nodejs/npm 20 packages.
COPY --from=builder /usr/local/bin/node /usr/local/bin/node
COPY --from=builder /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -sf /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

COPY docker/waai/package.json docker/waai/package-lock.json /opt/ccrm-waai/
RUN cd /opt/ccrm-waai && npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# Enable apache rewrite and headers modules, and let the checked-in .htaccess
# files actually take effect. Without AllowOverride the container ignores both
# the docroot guard and uploads/.htaccess, so security headers that shape how
# the browser treats an attachment (nosniff, CSP) behave differently here than
# on the shared hosting that serves production — which is exactly the class of
# bug that is hardest to reproduce locally.
RUN a2enmod rewrite headers && \
    printf '<Directory /var/www/html>\n    AllowOverride All\n</Directory>\n' \
      > /etc/apache2/conf-available/ccrm-htaccess.conf && \
    sed -i -E 's/^#?ServerTokens .*/ServerTokens Prod/; s/^#?ServerSignature .*/ServerSignature Off/' \
      /etc/apache2/conf-available/security.conf && \
    a2enconf ccrm-htaccess

COPY docker/dev-php.ini /usr/local/etc/php/conf.d/zz-ccrm-dev.ini

COPY --from=composer:2@sha256:e9b7acaf51666397cca0df2e570b7e1bf01a3bb8154737244025b6e215baaa0e /usr/bin/composer /usr/bin/composer

# Install PHP dependencies
COPY composer.json composer.lock /var/www/html/
RUN cd /var/www/html && composer install --no-dev --no-interaction --prefer-dist --no-scripts --no-plugins

# Copy compiled assets and PHP scripts to document root
COPY --from=builder /app/dist /var/www/html
COPY scripts/backup /var/www/html/scripts/backup

# Adjust permissions so Apache user (www-data) can write config.php and handle uploads
RUN chown -R www-data:www-data /var/www/html && \
    printf '#!/bin/sh\nset -e\n(while true; do sleep 60; su -s /bin/sh www-data -c "php /var/www/html/api/cron.php >/dev/null 2>&1" || true; done) &\nexec apache2-foreground "$@"\n' > /usr/local/bin/ccrm-entrypoint.sh && \
    chmod +x /usr/local/bin/ccrm-entrypoint.sh

EXPOSE 80
CMD ["/usr/local/bin/ccrm-entrypoint.sh"]
