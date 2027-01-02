# Windows event logs

Used by `../../evtx.test.ts` and the end-to-end tests (`apps/web/tests/network-tools.e2e.ts`).

All of them are samples of the evtx project (`samples/`, commit `af41bd7040e42f58cb2567ab330618f12e19ad1d`), under the MIT
licence, copyright 2019 Omer Ben-Amram: https://github.com/omerbenamram/evtx/blob/master/LICENSE-MIT

- `new-user-security.evtx` and `MSExchange_Management_wec.evtx` are unchanged.
- `Microsoft-Windows-LanguagePackSetup.evtx` had `%4Operational` in its name.
- `forwarded-events.evtx` is the first chunk of `Archive-ForwardedEvents-test.evtx`.

The values that the tests expect were compared with that project's own reader, version 0.8.9.
