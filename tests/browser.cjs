const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const recording = process.env.RECORD_DEMO;
    const size = { width: 1440, height: 900 };
    const started = Date.now(),
      titles = [];
    const page = await browser.newPage({
      viewport: size,
      ...(recording ? { recordVideo: { dir: recording, size } } : {}),
    });
    const scene = async (title, text, ms = 4300) => {
      if (!recording) return;
      titles.push([(Date.now() - started) / 1000, title, text]);
      await page.waitForTimeout(ms);
    };
    const url = "http://127.0.0.1:8001";
    const signIn = async (role) => {
      const key = fs
        .readFileSync(
          os.homedir() + "/.config/aegis-winter/" + role + ".key",
          "utf8",
        )
        .trim();
      assert.equal(
        (
          await page.request.post(url + "/api/login", { data: { key } })
        ).status(),
        200,
      );
      await page.reload();
      await page.locator(".profile .avatar").waitFor();
      await click("Dispatch");
    };
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.stack));
    page.setDefaultTimeout(12000);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto("http://127.0.0.1:8001");
    await page.getByLabel("Search shelters").waitFor();
    await scene(
      "AEGIS WINTER   /   DELHI",
      "A cold night, a limited donation. Which shelters should our volunteers visit first?",
    );
    await page.getByLabel("Search shelters").fill("NS 002");
    await page.locator(".record").click();
    await page.getByText("DUSIB shelter details").waitFor();
    await scene(
      "01    /    GOVERNMENT DATA",
      "Search 383 DUSIB shelter records. Occupancy helps estimate need until a shelter calls.",
    );
    await click("Close");
    if (!recording) {
      await page.getByLabel("Search shelters").fill("");
      await page.getByLabel("District", { exact: true }).selectOption("West");
      await click("Next");
      const csv = page.waitForEvent("download");
      await click("Export CSV");
      assert.match((await csv).suggestedFilename(), /Delhi-night-shelters/);
      await click("Dispatch");
      await page
        .getByLabel("Access key")
        .fill(
          fs
            .readFileSync(
              os.homedir() + "/.config/aegis-winter/coordinator.key",
              "utf8",
            )
            .trim(),
        );
      await click("Continue");
    } else await signIn("coordinator");
    await page.locator(".heading h1").getByText("Dispatch").waitFor();
    await page
      .locator(".metric")
      .filter({ hasText: "Available stock" })
      .getByText("0", { exact: true })
      .waitFor();
    await page.waitForTimeout(1400);
    await page.screenshot({ path: "/tmp/dispatch.jpg" });
    await page.locator("aside").getByText("Inventory").click();
    await click("Set depot");
    await page.getByLabel("Depot name").fill("Test Hub");
    await page.getByLabel("Latitude").fill("28.644");
    await page.getByLabel("Longitude").fill("77.218");
    await scene(
      "02    /    COORDINATOR",
      "Set the pickup point. We use an isolated test campaign for the entire demonstration.",
    );
    await click("Save depot");
    await page.getByText("Edit depot").waitFor();
    await click("Manage fleet");
    for (let i = 0; i < 4; i++) {
      await click("Add vehicle");
      await page
        .getByLabel("Name or registration")
        .nth(i)
        .fill("Van " + (i + 1));
      await page.getByLabel("Capacity", { exact: true }).nth(i).fill("60");
    }
    await scene(
      "03    /    CAPACITY",
      "Four vans can carry 60 blankets each. A vehicle can also be taken out of service.",
    );
    await click("Save fleet");
    await page.getByText("4 of 4 ready").waitFor();
    await click("Record stock");
    await page.getByLabel("Blanket quantity").fill("200");
    await page.getByLabel("Unique reference").fill("TEST-RCPT-01");
    await scene(
      "04    /    INVENTORY",
      "Record 200 donated blankets. A unique receipt protects against accidental double entry.",
    );
    await click("Confirm movement");
    await page
      .locator("article")
      .getByText(/Donation received/)
      .waitFor();
    await page.screenshot({ path: "/tmp/stock.jpg" });
    await click("Dispatch");
    await page.getByLabel("Find shelter").fill("NS 002");
    await page.locator(".shelter").filter({ hasText: "Katra Maula" }).click();
    await click("Record request");
    await page.getByLabel("Blankets still needed").fill("32");
    await page.getByLabel("Request reference").fill("TEST-NS002");
    await scene(
      "05    /    SHELTER REQUEST",
      "NS 002 asks for 32 blankets. The confirmed quantity replaces its estimate.",
    );
    await click("Save request");
    await page
      .getByText(/NS 2 requested 32/)
      .first()
      .waitFor();
    if (!recording) {
      await page.locator(".shelter").filter({ hasText: "Katra Maula" }).click();
      await click("Update census");
      await page.getByLabel("Residents", { exact: true }).fill("91");
      await click("Update shared plan");
      await page.getByText(/census · 91 residents/).waitFor();
      await click("Import CSV");
      await page.getByLabel("CSV data").fill("code,lat,lng\n862,28.63,77.219");
      await click("Confirm 1 updates");
      await page.getByText(/Imported 1 shelter/).waitFor();
      await click("Import CSV");
      await page.getByLabel("Import type").selectOption("census");
      await page
        .getByLabel("CSV data")
        .fill("code,people,vulnerable\n862,38,25");
      await click("Confirm 1 updates");
      await page.getByText(/Updated census for 1/).waitFor();
    }
    await page.getByLabel("Find shelter").fill("");
    await scene(
      "06    /    CITYWIDE PLANNING",
      "Every shelter is evaluated. Missing pins and outdated counts are held for review.",
    );
    await page.waitForTimeout(700);
    await page.screenshot({ path: "/tmp/routes.jpg" });
    await page.getByLabel("Map vehicle").selectOption({ index: 1 });
    await click("Expand map");
    await scene(
      "07    /    ROUTE BY VEHICLE",
      "OSRM supplies road times. OR-Tools sequences each van’s stops within the load limit.",
      5500,
    );
    await click("Expand map");
    await page.getByLabel("Map vehicle").selectOption({ index: 0 });
    if (!recording) {
      await click("Simulate");
      await click("Cold wave");
      await click("Run simulation");
      await page.getByText(/Scenario result · 200/).waitFor();
    }
    await page.locator("aside").getByText("Ask Aegis").click();
    await scene(
      "08    /    ASK AEGIS",
      "What if a vehicle breaks down during a cold wave?",
      2700,
    );
    if (process.env.TEST_LOCAL_AI) {
      await click("What if vehicle 2 breaks down during a cold wave?");
      await page.getByText("Restore Van 2").waitFor({ timeout: 60000 });
      await scene(
        "09    /    LOCAL AI",
        "Qwen interprets the question. The planner checks the resulting scenario and recovery options.",
      );
      await click("Open in Digital Twin");
      await page.getByText(/Scenario result · 180/).waitFor();
      await scene(
        "10    /    DIGITAL TWIN",
        "Only 180 blankets fit on three vans. The simulation leaves real inventory untouched.",
      );
    }
    await click("Dispatch");
    await click("Review plan");
    await page.locator(".arrival").first().waitFor();
    await scene(
      "11    /    HUMAN APPROVAL",
      "Back in the four-van plan, review the stops. Only a coordinator can reserve the 200 blankets.",
    );
    await click("Approve & reserve 200");
    await page.locator(".heading").getByText("Manage dispatch").click();
    await scene(
      "12    /    DYNAMODB LOCAL",
      "Approval saves stock and the audit event together. A stale inventory revision cannot win.",
    );
    await click("Close");
    await signIn("volunteer");
    await click("Settings");
    await page.getByText("Deny").first().waitFor();
    await scene(
      "13    /    AWS CEDAR",
      "Now signed in as a volunteer. Cedar allows pickup claims and denies inventory approval.",
      6000,
    );
    await click("Close");
    await page.locator(".heading").getByText("Manage dispatch").click();
    await page.getByText("Claim pickup", { exact: true }).first().click();
    await scene(
      "14    /    VOLUNTEER PICKUP",
      "Claim Van 1. Only the signed-in claimant can record its handovers.",
    );
    await click("Confirm pickup claim");
    await page
      .getByText(/pickup claimed by/)
      .first()
      .waitFor();
    await page.locator(".heading").getByText("Manage dispatch").click();
    await scene(
      "15    /    EXCLUSIVE CLAIM",
      "The shared manifest now identifies the pickup owner. Other volunteers cannot claim it again.",
    );
    await page.getByText("Record handover").first().click();
    await page.getByLabel("Delivery scope").selectOption({ index: 1 });
    await page
      .getByPlaceholder("Receipt or field report ID")
      .fill("TEST-HANDOVER-1");
    await scene(
      "16    /    HANDOVER",
      "Record a receipt for one stop. The remaining load stays reserved.",
    );
    await click("Confirm delivery");
    await page.getByText(/Van 1 delivered/).waitFor();
    await page.locator(".heading").getByText("Manage dispatch").click();
    await click("Close");
    await signIn("coordinator");
    const active = (await (await page.request.get(url + "/api/state")).json())
      .plan;
    const van = active.routes[0],
      site = active.sites[van.order.find((i) => !van.completed.includes(i))];
    await page
      .getByLabel("Find shelter")
      .fill("NS " + String(site.code).padStart(3, "0"));
    await page.locator(".queueRows .shelter").first().click();
    await page
      .getByRole("button", { name: /Record request|Revise request/ })
      .click();
    await page.getByLabel("Blankets still needed").fill("0");
    await page.getByLabel("Request reference").fill("TEST-UPDATE");
    await scene(
      "17    /    CHANGE MID-ROUTE",
      "Another shelter has enough blankets. The coordinator updates its remaining request to zero.",
    );
    await click("Save request");
    await page.getByText("Review hold").waitFor();
    await scene(
      "18    /    DELIVERY HOLD",
      "Handover is blocked at that stop. The stock stays reserved until it comes back to the depot.",
    );
    await page.locator(".heading").getByText("Manage dispatch").click();
    await click("Release pending loads");
    await scene(
      "19    /    RECONCILIATION",
      "After the vans return, release only undelivered blankets. The first receipt stays on record.",
    );
    await click("Confirm release");
    await page.getByText("Pending loads released").waitFor();
    const s = await (
      await page.request.get("http://127.0.0.1:8001/api/state")
    ).json();
    assert.equal(s.stock + s.delivered.reduce((a, b) => a + b, 0), 200);
    await click("Impact");
    await scene(
      "AEGIS WINTER    /    TEST CAMPAIGN",
      "One delivery recorded. Every other blanket accounted for. The next plan uses the revised request.",
      6000,
    );
    if (recording) {
      assert.deepEqual(errors, []);
      fs.writeFileSync(recording + "/scenes.json", JSON.stringify(titles));
      await page.context().close();
      console.log("Recorded demo");
      return;
    }
    await page.locator(".profile").click();
    await page.getByLabel("Search shelters").waitFor();
    assert.equal(
      (await page.request.get("http://127.0.0.1:8001/api/state")).status(),
      401,
    );
    assert.deepEqual(errors, []);
    console.log("Directory, authentication and operations passed");
  } finally {
    await browser.close();
  }
})();
