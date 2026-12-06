// The type of `@mondapac/translation-kit/manifest`, which the build writes next to the compiled
// package (scripts/generate-manifest.mjs). The API's tsconfig maps the subpath here, so that
// type-checking and linting need no build.
import type { Manifest } from './manifest';

export declare const MANIFEST: Manifest;
