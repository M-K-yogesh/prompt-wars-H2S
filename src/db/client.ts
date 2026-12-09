import { Collection, Db, MongoClient } from "mongodb";
import { env } from "@/src/lib/env";
import type {
  ItemDoc,
  ItemImageDoc,
  MatchDoc,
  NotificationDoc,
  RateLimitDoc,
  SessionDoc,
  UserDoc,
  VerificationDoc,
} from "./types";

declare global {
  var __finditMongoClientPromise: Promise<MongoClient> | undefined;
  var __finditIndexesEnsured: Promise<void> | undefined;
}

export function getMongoClient(): Promise<MongoClient> {
  if (!env.mongodbUri) {
    throw new Error("MONGODB_URI environment variable is not set.");
  }
  if (!globalThis.__finditMongoClientPromise) {
    const client = new MongoClient(env.mongodbUri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
    });
    globalThis.__finditMongoClientPromise = client.connect();
  }
  return globalThis.__finditMongoClientPromise;
}

export async function getDb(): Promise<Db> {
  const client = await getMongoClient();
  const db = client.db(env.mongodbDb);
  await ensureIndexes(db);
  return db;
}

export async function ensureIndexes(db: Db): Promise<void> {
  if (!globalThis.__finditIndexesEnsured) {
    globalThis.__finditIndexesEnsured = (async () => {
      await Promise.all([
        db.collection("users").createIndex({ email: 1 }, { unique: true }),
        db.collection("sessions").createIndex({ token_hash: 1 }, { unique: true }),
        db.collection("sessions").createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 }),
        db.collection("items").createIndex({ type: 1, category: 1, event_time: -1 }),
        db.collection("items").createIndex({ reporter_id: 1 }),
        db.collection("item_images").createIndex({ item_id: 1 }, { unique: true }),
        db.collection("matches").createIndex({ lost_id: 1 }),
        db.collection("matches").createIndex({ found_id: 1 }),
        db.collection("verifications").createIndex({ match_id: 1 }, { unique: true }),
        db.collection("notifications").createIndex({ user_id: 1, read: 1 }),
        db.collection("rate_limits").createIndex({ key: 1 }, { unique: true }),
        db.collection("rate_limits").createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 }),
      ]);
    })();
  }
  return globalThis.__finditIndexesEnsured;
}

export interface Collections {
  users: Collection<UserDoc>;
  sessions: Collection<SessionDoc>;
  items: Collection<ItemDoc>;
  item_images: Collection<ItemImageDoc>;
  matches: Collection<MatchDoc>;
  verifications: Collection<VerificationDoc>;
  notifications: Collection<NotificationDoc>;
  rate_limits: Collection<RateLimitDoc>;
}

export async function getCollections(): Promise<Collections> {
  const db = await getDb();
  return {
    users: db.collection<UserDoc>("users"),
    sessions: db.collection<SessionDoc>("sessions"),
    items: db.collection<ItemDoc>("items"),
    item_images: db.collection<ItemImageDoc>("item_images"),
    matches: db.collection<MatchDoc>("matches"),
    verifications: db.collection<VerificationDoc>("verifications"),
    notifications: db.collection<NotificationDoc>("notifications"),
    rate_limits: db.collection<RateLimitDoc>("rate_limits"),
  };
}
