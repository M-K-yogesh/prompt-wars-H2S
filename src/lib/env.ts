/**
 * Typed environment configuration for FindIt.
 */
export const env = {
  get mongodbUri(): string {
    return process.env.MONGODB_URI || "";
  },
  get mongodbDb(): string {
    return process.env.MONGODB_DB || "findit";
  },
  get geminiApiKey(): string {
    return process.env.GEMINI_API_KEY || "";
  },
  get geminiModel(): string {
    return process.env.GEMINI_MODEL || "gemini-2.0-flash";
  },
  get matchThreshold(): number {
    const raw = Number(process.env.MATCH_THRESHOLD ?? "40");
    return Number.isFinite(raw) ? raw : 40;
  },
  get timeWindowHours(): number {
    const raw = Number(process.env.TIME_WINDOW_HOURS ?? "336");
    return Number.isFinite(raw) ? raw : 336;
  },
  get demoLoginEnabled(): boolean {
    return (process.env.DEMO_LOGIN_ENABLED ?? "true").toLowerCase() !== "false";
  },
  get isProduction(): boolean {
    return process.env.NODE_ENV === "production";
  },
};
