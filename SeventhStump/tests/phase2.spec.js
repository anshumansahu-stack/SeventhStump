import { test, expect } from "@playwright/test";

/**
 * SeventhStump — Phase 2 smoke tests (sequential, headless Chromium @ :5173).
 *
 * Covers:
 *  1. Home lazily loads /data/overview.json and NEVER eagerly fetches /data/matchups.json
 *  2. All 6 routes render with zero uncaught page errors and non-empty chart containers
 *  3. ⌘K Command Bar "Chahal vs Raina" → Matchups screen showing the 33.3% historical rate
 *  4. Players min-balls slider below 120 reveals the Small Sample warning badge
 *
 * Run: npm run test:e2e
 */

/* ── 1. Lazy route-scoped loading ─────────────────────────────────────── */
test("Home loads overview.json and does NOT eagerly fetch matchups.json", async ({ page }) => {
  const dataRequests = [];
  page.on("request", (r) => {
    const u = r.url();
    if (u.includes("/data/")) dataRequests.push(u);
  });

  await page.goto("/");

  // shell badge + hero KPIs prove overview.json arrived and rendered
  await expect(page.getByText("Dataset verified")).toBeVisible();
  await expect(page.getByText("1,243").first()).toBeVisible();
  await expect(page.getByText("295,732").first()).toBeVisible();
  await expect(page.getByText("Blowout rate")).toBeVisible();

  // allow any (incorrectly) eager fetches time to fire, then assert the boundary
  await page.waitForTimeout(2000);
  const urls = dataRequests.join("\n");
  expect(urls, "overview.json should be fetched on Home").toContain("overview.json");
  expect(urls, "matchups.json (6 MB) must stay off the Home route").not.toContain("matchups.json");
});

/* ── 2. Route rendering: no uncaught errors, no empty chart containers ── */
const SCREENS = [
  { name: "Home",     link: null,                   minSurfaces: 1, heading: /Nineteen seasons of IPL intelligence/ },
  { name: "Players",  link: /Players & Death Lab/,  minSurfaces: 3, heading: /Players & Death Overs Lab/ },
  { name: "Matchups", link: /Matchup Engine/,       minSurfaces: 1, heading: /Bowler vs Batter Matchup Engine/ },
  { name: "Venues",   link: /Toss & Venues/,        minSurfaces: 3, heading: /Toss, Venues & Eras/ },
  { name: "Dynamics", link: /Match Dynamics/,       minSurfaces: 5, heading: /Match Dynamics/ },
];

for (const s of SCREENS) {
  test(`${s.name} route renders clean (no page errors, charts non-empty)`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/");
    if (s.link) {
      await page.getByRole("link", { name: s.link }).first().click();
    }

    await expect(page.getByRole("heading", { name: s.heading })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".recharts-surface").first()).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(async () => page.locator(".recharts-surface").count(), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(s.minSurfaces);

    expect(errors, `uncaught page errors: ${errors.join(" | ")}`).toEqual([]);
  });
}

test("Live route renders clean; Historical Replay mode shows the PP pace chart", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/live");
  await expect(page.getByRole("heading", { name: /Live Match Command Center/ })).toBeVisible();
  // offline state: honest banner + the Win-probability card hydrated with the
  // pre-match venue win split (zero placeholder boxes)
  await expect(page.getByText(/API offline — widgets run on local bundles/)).toBeVisible();
  await expect(page.getByText(/Pre-match venue win split/)).toBeVisible();

  // switch to the data-live replay state → PP pace gauge chart must render
  await page.getByRole("button", { name: /Historical Replay/ }).click();
  await expect(page.locator(".recharts-surface").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Historical replay scrubber/)).toBeVisible();

  expect(errors, `uncaught page errors: ${errors.join(" | ")}`).toEqual([]);
});

/* ── 3. ⌘K fuzzy intent routing ───────────────────────────────────────── */
test("Command Bar routes 'Chahal vs Raina' to Matchups with the 33.3% rate", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  const input = page.getByPlaceholder(/Ask SeventhStump/);
  await input.click();
  await input.fill("Chahal vs Raina");

  const candidate = page.getByRole("button", { name: /Matchup engine/ });
  await expect(candidate).toBeVisible({ timeout: 10_000 });
  await candidate.click();

  await page.waitForURL(/\/matchups\?/);
  // fuzzy resolution: "Chahal" → YS Chahal, "Raina" → SK Raina (matchups.json load included)
  await expect(
    page.getByRole("heading", { name: /YS Chahal vs SK Raina/ }),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/33\.3/).first()).toBeVisible();

  expect(errors, `uncaught page errors: ${errors.join(" | ")}`).toEqual([]);
});

/* ── 4. Min-balls slider → Small Sample badge ─────────────────────────── */
test("Players min-balls slider below 120 reveals the Small Sample badge", async ({ page }) => {
  await page.goto("/players");
  await expect(page.getByRole("heading", { name: /Players & Death Overs Lab/ })).toBeVisible();
  await expect(page.locator(".recharts-surface").first()).toBeVisible({ timeout: 30_000 });

  const badge = page.getByText("Small Sample · below 120-ball threshold");
  await expect(badge).toHaveCount(0); // hidden at the default threshold of 120

  const slider = page.locator('input[type="range"]');
  await expect(slider).toBeVisible();
  // React-safe value set (native setter + input event)
  await slider.evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, "value",
    ).set;
    setter.call(el, "50");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });

  await expect(badge).toBeVisible();
});