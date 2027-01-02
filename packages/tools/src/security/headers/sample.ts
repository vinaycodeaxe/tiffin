/** What an invented shop sends, with the mistakes that real sites often have. It's made up, like its cookie. */
export const SAMPLE_ADDRESS = 'shop.example';
export const SAMPLE = `HTTP/1.1 301 Moved Permanently
Server: nginx/1.24.0
Content-Type: text/html
Location: https://shop.example/

HTTP/2 200
server: nginx/1.24.0
content-type: text/html; charset=UTF-8
x-powered-by: PHP/8.1.2
set-cookie: PHPSESSID=3n8v5k2q7m4t9x1c; path=/
set-cookie: currency=INR; Max-Age=31536000; Path=/; Secure; SameSite=Lax
cache-control: public, max-age=600
content-security-policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src *
x-content-type-options: nosniff
x-xss-protection: 1; mode=block
referrer-policy: no-referrer-when-downgrade
`;
