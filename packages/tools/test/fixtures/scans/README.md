# Scans by Nmap

Used by `../../nmap.test.ts` and the end-to-end tests (`apps/web/tests/network-tools.e2e.ts`).

Both are from the test suite of python-libnmap (`libnmap/test/files/`, commit `f9887fc9add90e2e0b3c59671ec5ecd9bee8fcd3`),
unchanged, under the Apache License 2.0, copyright Ronald Bister: https://github.com/savon-noir/python-libnmap

`dionaea_scan.xml` is a scan of a honeypot, which pretends to have many weak spots. `full_sudo5.xml` is one of a home
network by an old version of Nmap. The values that the tests expect were compared with python-libnmap 0.7.3, and the
comparison of scans with Nmap's own ndiff.
