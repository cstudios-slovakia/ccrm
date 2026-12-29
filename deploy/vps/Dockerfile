# Production PHP/Apache image for a VPS install.
#
# Unlike the repo-root Dockerfile (dev only: builds the frontend inside the image
# and bakes in dist/), this image carries NO application code. The docroot is the
# git checkout bind-mounted at /var/www/html, because that is how CCRM is
# deployed everywhere: `php ccrm update` pulls, publishes dist/ over the docroot
# and migrates. The image only supplies the runtime that command needs.
FROM php:8.4-apache@sha256:1811802e779f3f1926156ff8d1b299437cc161cd8272c2db0144bb79273fcff9

COPY --from=mlocati/php-extension-installer:2.12.0@sha256:1afade3e29cfc97362cf5885e5ac333bf2faab1146cb28ebbb59b17e68f87e88 /usr/bin/install-php-extensions /usr/local/bin/
RUN chmod +x /usr/local/bin/install-php-extensions \
 && install-php-extensions pdo_mysql zip intl gmp bcmath opcache

# git + ssh: `php ccrm update` shells out to git. mysqldump: scripts/backup/db_backup.php.
# curl: the container-side cron tick. unzip: composer prefers it for dist archives.
RUN apt-get update \
 && apt-get upgrade -y \
 && apt-get install -y --no-install-recommends git openssh-client unzip curl default-mysql-client \
 && rm -rf /var/lib/apt/lists/*

# The MariaDB client verifies TLS by default and MySQL 8.4's certificate is
# self-signed, so mysqldump (backups) fails. The link is the private compose
# network, never the internet; PDO (mysqlnd) does not verify either.
RUN mkdir -p /etc/mysql/conf.d && printf '[client]\nskip-ssl\n' > /etc/mysql/conf.d/ccrm-client.cnf

COPY --from=composer:2@sha256:e9b7acaf51666397cca0df2e570b7e1bf01a3bb8154737244025b6e215baaa0e /usr/bin/composer /usr/bin/composer

# .htaccess files must take effect: they carry the config.php / .git / uploads
# guards and the security headers. remoteip restores the real client address
# behind Caddy (login throttling keys on REMOTE_ADDR).
RUN a2enmod rewrite headers remoteip expires && \
    sed -i -E 's/^#?ServerTokens .*/ServerTokens Prod/; s/^#?ServerSignature .*/ServerSignature Off/' \
      /etc/apache2/conf-available/security.conf
COPY apache-ccrm.conf /etc/apache2/conf-available/ccrm.conf
RUN a2enconf ccrm && a2disconf other-vhosts-access-log || true

COPY php.ini /usr/local/etc/php/conf.d/zz-ccrm.ini

# `git pull` runs as www-data, whose home is /var/www; the deploy key is mounted
# at /var/www/.ssh by docker-compose.yml.
ENV COMPOSER_HOME=/tmp/composer

WORKDIR /var/www/html
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD curl -fsS -o /dev/null -H 'Host: localhost' http://127.0.0.1/ || exit 1
