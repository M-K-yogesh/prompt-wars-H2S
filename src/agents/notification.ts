import { ObjectId } from "mongodb";
import { getCollections } from "@/src/db/client";

export async function createNotification(userId: ObjectId, message: string): Promise<void> {
  const { notifications } = await getCollections();
  await notifications.insertOne({
    user_id: userId,
    message,
    read: false,
    created_at: new Date(),
  });
}
