# Shared by the HTTP and HTTPS server blocks of playbombsquad.com.
root /var/www/playbombsquad;
index index.html;
error_page 404 /404.html;

location /.well-known/acme-challenge/ { root /var/www/letsencrypt; }

location / {
    try_files $uri $uri/ =404;
    add_header Cache-Control "public, max-age=300";
    include snippets/bombgang-security-headers.conf;
}
location ~* ^/(img/|style\.css) {
    add_header Cache-Control "public, max-age=86400";
    include snippets/bombgang-security-headers.conf;
}
location = /blogs { return 301 /blogs/; }

# PostHog analytics through our own domain, so ad blockers do not drop events.
# Hosts are looked up per request, so nginx still starts when DNS is down.
resolver 127.0.0.53 1.1.1.1 valid=300s ipv6=off;
resolver_timeout 5s;
location ^~ /ingest/static/ {
    set $ph_assets us-assets.i.posthog.com;
    rewrite ^/ingest/static/(.*)$ /static/$1 break;
    proxy_pass https://$ph_assets;
    proxy_set_header Host us-assets.i.posthog.com;
    proxy_ssl_server_name on;
    proxy_ssl_name us-assets.i.posthog.com;
}
location ^~ /ingest/ {
    set $ph_api us.i.posthog.com;
    rewrite ^/ingest/(.*)$ /$1 break;
    proxy_pass https://$ph_api;
    proxy_set_header Host us.i.posthog.com;
    proxy_ssl_server_name on;
    proxy_ssl_name us.i.posthog.com;
    client_max_body_size 20m;
    limit_req zone=bg_ingest burst=100 nodelay;
}

include snippets/bombgang.conf;
