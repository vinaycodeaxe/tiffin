# Pictures with something in them

Used by the unit tests (`../../stego.test.ts`) and the end-to-end tests (`apps/web/tests/inside-files.e2e.ts`).

- `mouse2.png`, `mouse4.png`, `logo1.png`, `plte1.png` and `extradata.png` are samples of
  [zsteg](https://github.com/zed-0xff/zsteg), copyright Andrey "Zed" Zaikin, under the MIT licence. They hide "Hello, world!"
  in the lowest bits in three ways, a ZIP in the palette, and "foobar3" after the end.
- `basn*.png` and `basn*-interlaced.png` are from Willem van Schaik's PngSuite, as libpng ships it (`contrib/pngsuite`), where
  the interlaced ones are called `ibasn*.png` or are in `interlaced`. Copyright Willem van Schaik, 1999, 2011, 2012.
  Permission to use, copy, modify, and distribute these images for any purpose and without fee is hereby granted.
- `stegano.png` and `stepic.png` were made for this test with the Python programs
  [stegano](https://github.com/cedricbonhomme/Stegano) and [stepic](https://pypi.org/project/stepic/).
- `texts.png`, `behind.jpg` and `comment.gif` were made for this test with Pillow: text in the three kinds of PNG chunks, a
  comment and a ZIP after the end of a JPEG, and a comment in a GIF.
