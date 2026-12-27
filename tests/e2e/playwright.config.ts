// SPDX-License-Identifier: GPL-3.0-or-later

import { defineConfig, devices } from "@playwright/test";

/**
 * Port of the bench harness dev server (bench/index.html). E2E_BENCH_PORT and
 * E2E_WEB_PORT change the ports, so that test runs in several checkouts at once
 * do not reuse each other's servers.
 */
export const BENCH_PORT = Number(process.env["E2E_BENCH_PORT"] ?? 5199);
/** Port of the web app's dev server (apps/web, the editor's development page). */
export const WEB_PORT = Number(process.env["E2E_WEB_PORT"] ?? 5198);
/**
 * Port of the server offline.spec.ts starts itself for the production build
 * of the web app (E2E_OFFLINE_PORT changes it).
 */
export const OFFLINE_PORT = Number(process.env["E2E_OFFLINE_PORT"] ?? 5197);

/**
 * Playwright's WebKit needs the libraries of the Ubuntu release it was built
 * for, so it runs where that is so (GitHub Actions) or when asked for with
 * E2E_WEBKIT=1; elsewhere the WebKit project is left out.
 */
const WEBKIT = Boolean(process.env["CI"] || process.env["E2E_WEBKIT"]);

// End-to-end tests are not part of `pnpm check`. They need browsers, which are
// installed separately with
// `pnpm --filter @galatsa/e2e exec playwright install chromium firefox`
// (and webkit, with its system libraries, where it can run).
export default defineConfig({
  testDir: ".",
  // One test at a time: benchmark runs must not compete for the CPU.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 1 : 0,
  reporter: [["list"]],
  use: {
    trace: "retain-on-failure",
  },
  webServer: [
    {
      command: `pnpm --filter @galatsa/bench exec vite --port ${BENCH_PORT} --strictPort`,
      url: `http://localhost:${BENCH_PORT}/`,
      reuseExistingServer: !process.env["CI"],
      timeout: 60_000,
    },
    {
      command: `pnpm --filter @galatsa/web exec vite --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}/`,
      reuseExistingServer: !process.env["CI"],
      timeout: 60_000,
    },
  ],
  projects: [
    {
      name: "chromium",
      testIgnore: "bench-*.spec.ts",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      // The storage layer in Firefox too (WebKit: see bench/README.md, "Storage
      // check"). Chromium runs it in the "chromium" project above.
      name: "storage-firefox",
      testMatch: "storage.spec.ts",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      // The editor's tests in Firefox; most run in WebKit too (the
      // "editor-webkit" project below). The stored pictures (*-visual) are
      // Firefox's and Chromium's only, and the image tests are left to the
      // WebKitGTK check there. Chromium runs them all in the "chromium"
      // project above. README.md lists what each covers.
      name: "editor-firefox",
      testMatch: [
        "main-flow.spec.ts",
        "advanced-mode.spec.ts",
        "guide.spec.ts",
        "recovery.spec.ts",
        "language.spec.ts",
        "editor.spec.ts",
        "selection.spec.ts",
        "selection-bar.spec.ts",
        "frames.spec.ts",
        "camera.spec.ts",
        "navigation.spec.ts",
        "shape-tool.spec.ts",
        "shapes-visual.spec.ts",
        "free-shapes.spec.ts",
        "freehand.spec.ts",
        "freehand-measure.spec.ts",
        "connectors.spec.ts",
        "courses.spec.ts",
        "media.spec.ts",
        "media-measure.spec.ts",
        "media-beside.spec.ts",
        "map.spec.ts",
        "map-insert.spec.ts",
        "map-style.spec.ts",
        "map-names.spec.ts",
        "map-places.spec.ts",
        "map-areas.spec.ts",
        "map-lines.spec.ts",
        "map-files.spec.ts",
        "examples.spec.ts",
        "map-symbols.spec.ts",
        "map-terrain.spec.ts",
        "map-heights.spec.ts",
        "map-details.spec.ts",
        "map-borders.spec.ts",
        "map-visual.spec.ts",
        "routes.spec.ts",
        "presentation.spec.ts",
        "images.spec.ts",
        "text-*.spec.ts",
        "links.spec.ts",
        "shell.spec.ts",
        "offline.spec.ts",
        "path-panel-frames.spec.ts",
        "path-editing.spec.ts",
        "colors.spec.ts",
        "colors-visual.spec.ts",
        "palette-patterns.spec.ts",
        "drawn-text-visual.spec.ts",
        "frame-styles.spec.ts",
        "frame-styles-visual.spec.ts",
        "guides.spec.ts",
        "rulers.spec.ts",
        "standalone-player.spec.ts",
        "export.spec.ts",
        "library.spec.ts",
        "export-images.spec.ts",
        "export-html.spec.ts",
        "export-pdf.spec.ts",
        "file-size.spec.ts",
        "large-file.spec.ts",
        "export-svg.spec.ts",
        "library-part-2.spec.ts",
        "versions.spec.ts",
        "table.spec.ts",
        "table-paste.spec.ts",
        "table-measure.spec.ts",
        "chart.spec.ts",
        "chart-visual.spec.ts",
        "image-adjust.spec.ts",
        "image-transparency.spec.ts",
        "late-fonts.spec.ts",
        "import-pdf.spec.ts",
        "import-svg.spec.ts",
        "import-pptx.spec.ts",
        "own-fonts.spec.ts",
      ],
      use: { ...devices["Desktop Firefox"] },
    },
    ...(WEBKIT
      ? [
          {
            name: "editor-webkit",
            testMatch: [
              "main-flow.spec.ts",
              "advanced-mode.spec.ts",
              "recovery.spec.ts",
              "language.spec.ts",
              "editor.spec.ts",
              "selection.spec.ts",
              "selection-bar.spec.ts",
              "frames.spec.ts",
              "camera.spec.ts",
              "navigation.spec.ts",
              "shape-tool.spec.ts",
              "free-shapes.spec.ts",
              "freehand.spec.ts",
              "connectors.spec.ts",
              "courses.spec.ts",
              "media.spec.ts",
              "routes.spec.ts",
              "path-editing.spec.ts",
              "presentation.spec.ts",
              "shell.spec.ts",
              "text-*.spec.ts",
              "links.spec.ts",
              "table.spec.ts",
              "table-paste.spec.ts",
              "chart.spec.ts",
              "map.spec.ts",
              "map-insert.spec.ts",
              "map-style.spec.ts",
              "map-names.spec.ts",
              "map-places.spec.ts",
              "map-areas.spec.ts",
              "map-lines.spec.ts",
              "map-files.spec.ts",
              "examples.spec.ts",
              "map-symbols.spec.ts",
              "map-terrain.spec.ts",
              "map-heights.spec.ts",
              "map-details.spec.ts",
              "map-borders.spec.ts",
              "map-visual.spec.ts",
              "image-adjust.spec.ts",
              "image-transparency.spec.ts",
              "late-fonts.spec.ts",
              "colors.spec.ts",
              "palette-patterns.spec.ts",
              "frame-styles.spec.ts",
              "guides.spec.ts",
              "rulers.spec.ts",
              "standalone-player.spec.ts",
              "export.spec.ts",
              "library.spec.ts",
              "export-images.spec.ts",
              "export-html.spec.ts",
              "export-pdf.spec.ts",
              "export-svg.spec.ts",
              "library-part-2.spec.ts",
              "versions.spec.ts",
              "import-pdf.spec.ts",
              "import-svg.spec.ts",
              "import-pptx.spec.ts",
              "own-fonts.spec.ts",
            ],
            use: { ...devices["Desktop Safari"] },
          },
        ]
      : []),
    {
      name: "bench-chromium",
      testMatch: "bench-*.spec.ts",
      // No device preset: it would replace the browser's real user agent, which the
      // results record. "chromium" is the full browser in its new headless mode,
      // closer to a normal window than the separate headless shell.
      use: {
        browserName: "chromium",
        channel: "chromium",
        baseURL: `http://localhost:${BENCH_PORT}`,
        viewport: { width: 1400, height: 1000 },
        launchOptions: {
          // Exact performance.memory values, and measureUserAgentSpecificMemory()
          // without waiting for the next garbage collection.
          args: [
            "--enable-precise-memory-info",
            "--enable-blink-features=ForceEagerMeasureMemory",
          ],
        },
      },
    },
    {
      name: "bench-firefox",
      testMatch: "bench-*.spec.ts",
      use: {
        browserName: "firefox",
        baseURL: `http://localhost:${BENCH_PORT}`,
        viewport: { width: 1400, height: 1000 },
      },
    },
  ],
});
