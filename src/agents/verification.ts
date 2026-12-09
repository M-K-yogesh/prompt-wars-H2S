import type { ItemDoc, VerificationQuestion } from "@/src/db/types";
import { generateGeminiJson } from "@/src/lib/gemini";

const PASS_CONFIDENCE = 0.55;

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function normalizedLevenshtein(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

export function fallbackGenerateQuestions(foundItem: ItemDoc): VerificationQuestion[] {
  const hidden = (foundItem.hidden_details || "").trim();
  const clauses = hidden
    .split(/[;\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const questions: VerificationQuestion[] = [];
  clauses.slice(0, 3).forEach((clause, idx) => {
    if (clause.includes(":")) {
      const [label, expected] = clause.split(":", 2);
      if (label.trim() && expected.trim()) {
        questions.push({
          id: idx + 1,
          text: `What is the ${label.trim().toLowerCase()} on or inside this ${foundItem.category}?`,
          expected: expected.trim(),
        });
        return;
      }
    }
    questions.push({
      id: idx + 1,
      text: `Provide a private identifying detail about this ${foundItem.category} (check #${idx + 1}).`,
      expected: clause,
    });
  });

  if (questions.length < 2) {
    questions.push({
      id: questions.length + 1,
      text: "Approximately where did you lose this item?",
      expected: foundItem.location,
    });
  }
  return questions.slice(0, 3);
}

export async function generateVerificationQuestions(foundItem: ItemDoc): Promise<VerificationQuestion[]> {
  const hidden = (foundItem.hidden_details || "").trim();
  if (hidden) {
    const prompt = `Generate 2 to 3 specific ownership verification questions from these HIDDEN DETAILS of a found ${foundItem.category} (${foundItem.title}). Never reveal the answer in the question.
Return ONLY a JSON array of objects: [{"id": 1, "text": "...", "expected": "..."}].
Hidden Details: ${hidden}`;

    const ai = await generateGeminiJson<VerificationQuestion[]>(prompt);
    if (Array.isArray(ai) && ai.length > 0) {
      const cleaned = ai
        .slice(0, 3)
        .filter((q) => q && q.text && q.expected)
        .map((q, i) => ({ id: i + 1, text: String(q.text).trim(), expected: String(q.expected).trim() }));
      if (cleaned.length > 0) return cleaned;
    }
  }
  return fallbackGenerateQuestions(foundItem);
}

export function fallbackEvaluateAnswers(
  questions: VerificationQuestion[],
  submitted: Array<{ question_id: number; answer: string }>
): { verified: boolean; confidence: number; reason: string } {
  if (!questions.length) {
    return { verified: false, confidence: 0, reason: "No verification questions available." };
  }
  const ansMap = new Map(submitted.map((a) => [a.question_id, a.answer.trim().toLowerCase()]));
  const scores = questions.map((q) => {
    const exp = q.expected.trim().toLowerCase();
    const ans = ansMap.get(q.id) || "";
    if (!exp || !ans) return 0;
    if (exp === ans) return 1;
    if ((exp.length >= 3 && ans.includes(exp)) || (ans.length >= 3 && exp.includes(ans))) return 0.95;

    const expNums: string[] = exp.match(/\d+/g) ?? [];
    const ansNums: string[] = ans.match(/\d+/g) ?? [];
    if (expNums.length > 0 && !expNums.some((n) => ansNums.includes(n))) return 0.15;

    const expTok = new Set(exp.match(/[a-z0-9]+/g) || []);
    const ansTok = new Set(ans.match(/[a-z0-9]+/g) || []);
    let overlap = 0;
    for (const t of expTok) if (ansTok.has(t)) overlap++;
    const tokRecall = expTok.size ? overlap / expTok.size : 0;
    return Math.max(tokRecall, normalizedLevenshtein(exp, ans));
  });

  const confidence = Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(3));
  const verified = confidence >= PASS_CONFIDENCE;
  return {
    verified,
    confidence,
    reason: verified ? "Answers matched the item's hidden details." : "Answers did not match hidden details.",
  };
}

export async function evaluateVerificationAnswers(
  questions: VerificationQuestion[],
  submitted: Array<{ question_id: number; answer: string }>
): Promise<{ verified: boolean; confidence: number; reason: string }> {
  const ansMap = new Map(submitted.map((a) => [a.question_id, a.answer]));
  const pairs = questions.map((q) => ({
    id: q.id,
    question: q.text,
    expected: q.expected,
    claimant_answer: ansMap.get(q.id) || "",
  }));

  const prompt = `Evaluate ownership verification answers. Accept equivalent phrasing and minor typos.
Return ONLY JSON: {"verified": boolean, "confidence": number (0..1), "reason": "1 sentence without leaking expected"}.
Pairs: ${JSON.stringify(pairs)}`;

  const ai = await generateGeminiJson<{ verified?: boolean; confidence?: number; reason?: string }>(prompt);
  if (ai && typeof ai.verified === "boolean" && typeof ai.confidence === "number") {
    return {
      verified: ai.verified,
      confidence: Number(Math.max(0, Math.min(1, ai.confidence)).toFixed(3)),
      reason: String(ai.reason || "Evaluated via AI verification."),
    };
  }
  return fallbackEvaluateAnswers(questions, submitted);
}
