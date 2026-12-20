// Exercise the deployed UI in a fresh browser context without operator keys.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

async function checkDirectory() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage({
      baseURL: process.env.AEGIS_PUBLIC_URL || "https://aegis.ascend-x.dev/",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(15000);
    const ready = await page.request.get("/ready");
    assert.equal(ready.status(), 200);
    assert.equal((await ready.json()).status, "ready");
    const state = await page.request.get("/api/state", { maxRedirects: 0 });
    assert.equal(state.status(), 401, "Private state must require sign-in");

    const directory = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/shelters",
    );
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const { records } = await (await directory).json();
    assert.ok(records.length > 0, "Empty shelter directory");
    assert.equal(new Set(records.map((r) => r.code)).size, records.length);
    const shelter = records[0];
    await page
      .getByLabel("Search shelters")
      .fill("NS " + String(shelter.code).padStart(3, "0"));
    await page.locator(".record").filter({ hasText: shelter.name }).click();
    await page.getByText("DUSIB shelter details").waitFor();
    assert.deepEqual(errors, []);
    console.log(
      `${records.length} unique shelters. Search and details rendered. Private state returned 401.`,
    );
  } finally {
    await browser.close();
  }
}

checkDirectory().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
