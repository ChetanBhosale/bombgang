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
location ^~ /ingest/static/ {
    proxy_pass https://us-assets.i.posthog.com/static/;
    proxy_set_header Host us-assets.i.posthog.com;
    proxy_ssl_server_name on;
}
location ^~ /ingest/ {
    proxy_pass https://us.i.posthog.com/;
    proxy_set_header Host us.i.posthog.com;
    proxy_ssl_server_name on;
    client_max_body_size 20m;
    limit_req zone=bg_ingest burst=100 nodelay;
}

include snippets/bombgang.conf;
