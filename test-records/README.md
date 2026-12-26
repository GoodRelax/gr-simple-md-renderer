# Test records

This folder holds the records of the release tests only (the run before develop goes into main).
The test policy is in `spec/grsmd_gen2_spec_ja.md` section 1.8; the specs themselves hold no results.

- `<version>/` (the compact version form of spec 1.7.1): one folder per release.
  - `vitest-junit.xml`: JUnit XML of the full `npm test` run.
  - `e2e-junit.xml`: JUnit XML of the full `npm run test:e2e` run (`e2e-firefox-junit.xml` when Firefox ran), and `e2e-alone-junit.xml` of the tests that run one after another.
  - `manual-test-record-ja.md`: the manual record of the PRT cases (all `@manual`), Result in Cucumber values.
- `manual-test-record-template-ja.md`: the template of the manual record (one row per PRT case).
- `gen2-v2.0-2026-03-07/`: the 27 Pass results that the test spec held before v2.63.

Every run writes its XML to the gitignored `output/test-results/` (a run of chosen files replaces it too,
so only the XML of a full run counts). Only a release run is copied here,
after a count of personal data (personal names, personal absolute paths, machine names, e-mail
addresses, secrets) shows 0.
