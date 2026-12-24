# Plan builder, screenshots (not part of CI)

Renders Memberships › Programs, one program, one plan (with publish, versions,
schedule and estimate), Plans and Library with sample data
(`test/membership-builder-data.ts`) and a mocked `/api/`, at 390 and 1180 px in light and dark.
Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/membership-builder-shots/run.mjs <out-dir>
