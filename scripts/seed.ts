import "dotenv/config";
import dotenv from "dotenv";
import crypto from "node:crypto";
import { getCollections, getMongoClient } from "../src/db/client";
import { hashPassword } from "../src/lib/auth";
import { runIntakeAgent } from "../src/agents/intake";
import { findMatchesForItem } from "../src/agents/matching";
import type { ItemDoc } from "../src/db/types";

dotenv.config({ path: ".env.local" });

async function seed() {
  const { users, items, matches, notifications } = await getCollections();

  const existingCount = await items.countDocuments();
  if (existingCount > 0) {
    console.log(`Database already has ${existingCount} item(s). Skipping seed.`);
    await (await getMongoClient()).close();
    return;
  }

  const demoEmail = "demo@campus.edu";
  const demoPassword = process.env.DEMO_USER_PASSWORD || crypto.randomBytes(9).toString("base64url");
  const { hash: h1, salt: s1 } = hashPassword(demoPassword);
  const { hash: h2, salt: s2 } = hashPassword(crypto.randomBytes(12).toString("hex"));

  const demoRes = await users.findOneAndUpdate(
    { email: demoEmail },
    { $setOnInsert: { name: "Demo Student", email: demoEmail, password_hash: h1, salt: s1, created_at: new Date() } },
    { upsert: true, returnDocument: "after" }
  );
  const alexRes = await users.findOneAndUpdate(
    { email: "alex@campus.edu" },
    { $setOnInsert: { name: "Alex Rivera", email: "alex@campus.edu", password_hash: h2, salt: s2, created_at: new Date() } },
    { upsert: true, returnDocument: "after" }
  );

  const demoId = demoRes!._id!;
  const alexId = alexRes!._id!;
  const now = Date.now();

  const rawItems: Array<Omit<ItemDoc, "_id" | "attributes" | "status" | "created_at">> = [
    {
      type: "lost",
      title: "Black Sony WH-1000XM5 Headphones",
      description: "Black over-ear Sony wireless headphones in dark grey case with scratch on left earcup.",
      category: "electronics",
      location: "Main Library 2nd Floor",
      event_time: new Date(now - 18 * 3600000),
      reporter_id: demoId,
    },
    {
      type: "lost",
      title: "Brown Fossil Leather Wallet",
      description: "Slim brown leather bifold wallet lost near Student Union.",
      category: "wallet",
      location: "Student Union",
      event_time: new Date(now - 10 * 3600000),
      reporter_id: demoId,
    },
    {
      type: "found",
      title: "Sony Wireless Over-Ear Headphones",
      description: "Found black Sony headphones inside grey zippered case on library study table.",
      category: "electronics",
      hidden_details: "sticker: NASA shuttle inside case; cable: short orange USB-C",
      location: "Main Library Quiet Zone",
      event_time: new Date(now - 16 * 3600000),
      reporter_id: alexId,
    },
    {
      type: "found",
      title: "Brown Leather Bifold Wallet",
      description: "Found brown Fossil leather wallet on a bench outside Student Union.",
      category: "wallet",
      hidden_details: "ID card: Demo Student; charm: gold star; note: 4829",
      location: "Student Union Entrance",
      event_time: new Date(now - 8 * 3600000),
      reporter_id: alexId,
    },
    {
      type: "lost",
      title: "Blue HydroFlask Water Bottle",
      description: "Cobalt blue 32oz stainless steel HydroFlask bottle with mountain sticker.",
      category: "bottle",
      location: "Campus Gym",
      event_time: new Date(now - 48 * 3600000),
      reporter_id: demoId,
    },
  ];

  const inserted: ItemDoc[] = [];
  for (const r of rawItems) {
    const intake = await runIntakeAgent({ title: r.title, description: r.description, categoryHint: r.category });
    const doc: ItemDoc = {
      ...r,
      category: intake.category,
      attributes: intake.attributes,
      status: "REPORTED",
      analysis_hash: intake.analysisHash,
      created_at: new Date(),
    };
    const res = await items.insertOne(doc);
    doc._id = res.insertedId;
    inserted.push(doc);
  }

  for (const lost of inserted.filter((i) => i.type === "lost")) {
    const founds = inserted.filter((i) => i.type === "found");
    const foundMatches = findMatchesForItem(lost, founds);
    for (const m of foundMatches) {
      await matches.insertOne({
        lost_id: m.lost._id!,
        found_id: m.found._id!,
        score: m.score,
        breakdown: m.breakdown,
        status: "MATCHED",
        created_at: new Date(),
      });
      await items.updateMany({ _id: { $in: [m.lost._id!, m.found._id!] } }, { $set: { status: "MATCHED" } });
      await notifications.insertOne({
        user_id: m.lost.reporter_id,
        message: `Potential match found (${m.score.toFixed(1)}%) for "${m.lost.title}".`,
        read: false,
        created_at: new Date(),
      });
    }
  }

  console.log(`Seed complete! Demo login: ${demoEmail} / ${demoPassword} (or use "Try demo account")`);
  await (await getMongoClient()).close();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
