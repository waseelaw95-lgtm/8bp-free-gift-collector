import puppeteer from "puppeteer";

import { logger } from "./logger.js";
import { makeRewardData } from "./utils.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Finds a visible button whose trimmed text matches `re`.
 */
const waitForButton = async (page, re, timeout) => {
  const handle = await page.waitForFunction(
    (src) => {
      const rx = new RegExp(src, "i");
      return [...document.querySelectorAll("button")].find(
        (b) => rx.test(b.innerText.trim()) && b.offsetParent !== null
      );
    },
    { timeout },
    re.source
  );
  return handle.asElement();
};

/**
 *
 * @param {string} userUniqueID
 * @returns {string[]}
 *
 */
export const collectRewards = async (userUniqueID) => {
  const pageUrl = "https://8ballpool.com/shop";
  const TIMEOUT = 30000;
  const BROWSER_ARGS = ["--no-sandbox", "--disable-setuid-sandbox"];

  logger("debug", "🚀 Launching browser...");
  const browser = await puppeteer.launch({ headless: true, args: BROWSER_ARGS });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.setUserAgent(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
  );

  logger("info", `🌐 Navigating to ${pageUrl}`);
  await page.goto(pageUrl, { waitUntil: "networkidle2" });

  logger("debug", "⏳ Waiting for Login button");
  const loginButton = await waitForButton(page, /^login$/, TIMEOUT);
  await loginButton.click();

  const INPUT = 'input[placeholder*="Unique ID" i]';
  await page.waitForSelector(INPUT, { visible: true, timeout: TIMEOUT });
  await page.type(INPUT, userUniqueID, { delay: 50 });

  const goButton = await waitForButton(page, /^go$/, TIMEOUT);
  await goButton.click();

  await waitForButton(page, /^logout$/, TIMEOUT).catch(() => null);
  await sleep(4000);
  logger("success", "✅ User logged in.");

  // Every free gift has a button reading "Claim" (or "Claimed" once taken today).
  const describe = (btn) =>
    btn.evaluate((b) => {
      let card = b;
      for (let i = 0; i < 6 && card.parentElement; i++) {
        card = card.parentElement;
        if (card.querySelector("img")) break;
      }
      const img = card.querySelector("img");
      const lines = card.innerText.split("\n").map((s) => s.trim()).filter(Boolean);
      const name = lines.find((l) => !/^(claim|claimed|x?\d[\d.,]*[km]?)$/i.test(l) && !/new reward/i.test(l)) || "Free gift";
      const qty = lines.find((l) => /^x?\d[\d.,]*[km]?$/i.test(l)) || "";
      return { src: img ? img.getAttribute("src") : "", name, qty, text: b.innerText.trim() };
    });

  const rewards = [];
  const seen = new Set();
  for (let round = 0; round < 10; round++) {
    const buttons = await page.$$("button");
    let clicked = false;
    for (const btn of buttons) {
      const info = await describe(btn);
      if (!/^claim(ed)?$/i.test(info.text)) continue;
      const key = info.name + info.src;
      if (!seen.has(key)) {
        seen.add(key);
        rewards.push(makeRewardData(info.src, info.name, info.qty));
      }
      if (/^claim$/i.test(info.text)) {
        logger("info", `⏳ Claiming: ${info.name}`);
        await btn.evaluate((b) => b.scrollIntoView({ block: "center" }));
        await btn.click();
        await sleep(3000);
        logger("success", `🎉 Claimed: ${info.name}`);
        clicked = true;
        break; // page re-renders after a claim; rescan
      }
    }
    if (!clicked) break;
  }

  await browser.close();
  logger("info", "❎ Browser closed.");

  if (rewards.length === 0) {
    logger("warn", "⚠️ No free rewards found.");
    throw new Error("No rewards found");
  }

  return rewards;
};
