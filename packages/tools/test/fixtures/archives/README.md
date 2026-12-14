# Archive fixtures

Used by the unit tests (`../archives.test.ts`) and the end-to-end tests (`apps/web/tests/archives.e2e.ts`).

- `rar4.rar`, `rar5.rar`, `encrypted.rar` and `lzma2.7z` are real RAR 4, RAR 5 and 7-Zip (LZMA2)
  archives from libarchive's test suite (v3.7.4: `test_read_format_rar.rar.uu`,
  `test_read_format_rar5_multiple_files.rar.uu`, `test_read_format_rar_encryption_data.rar.uu`,
  `test_read_format_7zip_lzma2.7z.uu`, uudecoded). libarchive is copyright Tim Kientzle and
  contributors, under the BSD 2-Clause licence.
- `sample.tar.xz` and `sample.tar.bz2` hold `notes/hello.txt` ("Hello from Tiffin\n") and
  `data/numbers.csv` ("n\n1\n2\n3\n"), made with bsdtar 3.5.3 (`--format ustar`).
- `names.zip` and `names.7z` hold `café.txt` ("cafe\n"), `फ़ोल्डर/नमस्ते.txt` ("namaste\n") and
  `日本語.txt` ("konnichiwa\n"), made with bsdtar 3.5.3, for non-Latin file names.
