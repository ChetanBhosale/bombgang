# Shared by the HTTP and HTTPS server blocks of playbombsquad.com.
root /var/www/playbombsquad;
index index.html;
error_page 404 /404.html;

location /.well-known/acme-challenge/ { root /var/www/letsencrypt; }

location / {
    try_files $uri $uri/ =404;
    add_header Cache-Control "public, max-age=300";
}
location ~* ^/(img/|style\.css) {
    add_header Cache-Control "public, max-age=86400";
}
location = /blogs { return 301 /blogs/; }

include snippets/bombgang.conf;
