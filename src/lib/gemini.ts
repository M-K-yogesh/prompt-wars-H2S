import { GoogleGenAI } from "@google/genai";
import { env } from "./env";

const GEMINI_TIMEOUT_MS = 8000;

function parseJsonSafe<T>(raw: string | undefined): T | null {
  if (!raw) return null;
  let text = raw.trim();
  if (text.startsWith("```")) {
    const lines = text.split("\n");
    if (lines[0]?.startsWith("```")) lines.shift();
    if (lines[lines.length - 1]?.startsWith("```")) lines.pop();
    text = lines.join("\n").trim();
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function withTimeout<T>(promise: Promise<T>, ms = GEMINI_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Gemini request timed out")), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function generateGeminiJson<T>(
  prompt: string,
  image?: { buffer: Buffer; mime: string } | null
): Promise<T | null> {
  if (!env.geminiApiKey) return null;

  try {
    const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
    const contents: Array<string | { inlineData: { data: string; mimeType: string } }> = [prompt];
    if (image) {
      contents.push({
        inlineData: {
          data: image.buffer.toString("base64"),
          mimeType: image.mime,
        },
      });
    }

    const response = await withTimeout(
      ai.models.generateContent({
        model: env.geminiModel,
        contents,
        config: {
          responseMimeType: "application/json",
          temperature: 0.1,
        },
      })
    );
    return parseJsonSafe<T>(response.text);
  } catch {
    return null;
  }
}
