# Files inside a file

`parts.bin.gz` is 30 small files one after the other, with random bytes between them. `file-parts.test.ts` has the list of
their places. They were made for this test with Pillow (PNG, JPEG, GIF, BMP, TIFF, WebP, AVIF, ICO, JPEG 2000), `sips`
(HEIC, PSD), `afconvert` (AIFF, M4A), `bsdtar` (CPIO, AR), `textutil` (RTF, DOC), `openssl` (certificate) and Python (WAV,
ZIP, TAR, xz, SQLite, and 7z, Zstandard and LZ4 with py7zr, zstandard and lz4).
