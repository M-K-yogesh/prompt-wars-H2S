import type { Binary, ObjectId } from "mongodb";

export type ItemType = "lost" | "found";

export type WorkflowStatus =
  | "REPORTED"
  | "MATCHED"
  | "VERIFYING"
  | "VERIFIED"
  | "RETURNED";

export interface ItemAttributes {
  color: string;
  brand: string;
  material: string;
  marks: string[];
  summary: string;
  analysis_source?: "gemini" | "fallback";
}

export interface UserDoc {
  _id?: ObjectId;
  name: string;
  email: string;
  password_hash: string;
  salt: string;
  created_at: Date;
}

export interface SessionDoc {
  _id?: ObjectId;
  token_hash: string;
  user_id: ObjectId;
  expires_at: Date;
  created_at: Date;
}

export interface ItemDoc {
  _id?: ObjectId;
  type: ItemType;
  title: string;
  description: string;
  category: string;
  attributes: ItemAttributes;
  hidden_details?: string;
  has_image?: boolean;
  location: string;
  event_time: Date;
  reporter_id: ObjectId;
  status: WorkflowStatus;
  analysis_hash?: string;
  created_at: Date;
}

export interface ItemImageDoc {
  _id?: ObjectId;
  item_id: ObjectId;
  mime: string;
  data: Binary;
}

export interface ScoreBreakdownItem {
  factor: "category" | "attributes" | "text" | "location" | "time";
  points: number;
  max: number;
  reason?: string;
}

export interface MatchDoc {
  _id?: ObjectId;
  lost_id: ObjectId;
  found_id: ObjectId;
  score: number;
  breakdown: ScoreBreakdownItem[];
  status: WorkflowStatus;
  created_at: Date;
}

export interface VerificationQuestion {
  id: number;
  text: string;
  expected: string;
}

export interface VerificationDoc {
  _id?: ObjectId;
  match_id: ObjectId;
  claimant_id: ObjectId;
  questions: VerificationQuestion[];
  attempts: number;
  result: "pending" | "verified" | "not_verified" | "locked";
  confidence: number;
  updated_at: Date;
}

export interface NotificationDoc {
  _id?: ObjectId;
  user_id: ObjectId;
  message: string;
  read: boolean;
  created_at: Date;
}

export interface RateLimitDoc {
  _id?: ObjectId;
  key: string;
  count: number;
  expires_at: Date;
}
