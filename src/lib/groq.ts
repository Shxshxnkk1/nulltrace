import Groq from 'groq-sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { geminiVision } from '@/lib/gemini';
import { openai } from '@/lib/openai';

export const groqModel = 'openai/gpt-oss-20b';
export const groqVisionModel = 'meta-llama/llama-4-scout-17b-16e-instruct';

export function getGroqClient(customKey?: string) {
  return new Groq({
    apiKey: customKey || process.env.GROQ_API_KEY || '',
  });
}

// Default singleton for compatibility
const defaultGroq = getGroqClient();

async function geminiTextFallback(
  messages: { role: 'user' | 'assistant' | 'system'; content: string }[],
  jsonMode = false
): Promise<string> {
  const geminiKey = process.env.GEMINI_API_KEY;
  if (!geminiKey) {
    throw new Error('GEMINI_API_KEY is not configured');
  }
  const genAI = new GoogleGenerativeAI(geminiKey);
  const prompt = messages
    .map((m) => `${m.role.toUpperCase()}: ${m.content}`)
    .join('\n\n');

  let lastErr: unknown;
  for (const modelName of ['gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
    try {
      const gemModel = genAI.getGenerativeModel({ model: modelName });
      const res = await gemModel.generateContent({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        ...(jsonMode ? { generationConfig: { responseMimeType: 'application/json' } } : {}),
      });
      return res.response.text() || '';
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function openaiTextFallback(
  messages: { role: 'user' | 'assistant' | 'system'; content: string }[],
  jsonMode = false,
  maxTokens = 1024,
  temperature = 0.2
): Promise<string> {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not configured');
  }
  const completion = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages,
    max_tokens: maxTokens,
    temperature,
    ...(jsonMode ? { response_format: { type: 'json_object' as const } } : {}),
  });
  return completion.choices[0]?.message?.content || '';
}

export async function groqChat(
  messages: { role: 'user' | 'assistant' | 'system'; content: string }[],
  customKey?: string
) {
  const effectiveKey = customKey || process.env.GROQ_API_KEY;
  if (effectiveKey && effectiveKey.trim().length > 5) {
    try {
      const client = getGroqClient(customKey);
      const completion = await client.chat.completions.create({
        model: groqModel,
        messages,
        max_tokens: 1024,
        temperature: 0.7,
      });
      console.log(`[Nulltrace AI] Served by Groq (${groqModel})`);
      return completion.choices[0]?.message?.content || '';
    } catch (err) {
      console.warn(`[Nulltrace AI] Groq (${groqModel}) failed, falling back:`, err);
    }
  }
  try {
    return await geminiTextFallback(messages, false);
  } catch (gemErr) {
    if (!process.env.OPENAI_API_KEY) throw gemErr;
    return await openaiTextFallback(messages, false, 1024, 0.7);
  }
}

export async function groqJsonChat(
  messages: { role: 'user' | 'assistant' | 'system'; content: string }[],
  maxTokens = 2048,
  temperature = 0.1,
  customKey?: string
) {
  const effectiveKey = customKey || process.env.GROQ_API_KEY;
  if (effectiveKey && effectiveKey.trim().length > 5) {
    try {
      const client = getGroqClient(customKey);
      const completion = await client.chat.completions.create({
        model: groqModel,
        messages,
        max_tokens: maxTokens,
        temperature,
        response_format: { type: 'json_object' },
      });
      console.log(`[Nulltrace AI] JSON served by Groq (${groqModel})`);
      return completion.choices[0]?.message?.content || '';
    } catch (err) {
      console.warn(`[Nulltrace AI] Groq JSON (${groqModel}) failed, falling back:`, err);
    }
  }
  try {
    return await geminiTextFallback(messages, true);
  } catch (gemErr) {
    if (!process.env.OPENAI_API_KEY) throw gemErr;
    return await openaiTextFallback(messages, true, maxTokens, temperature);
  }
}

export async function groqGenerate(prompt: string, customKey?: string) {
  return groqChat([{ role: 'user', content: prompt }], customKey);
}

export async function groqVision(
  base64Image: string,
  mimeType: string,
  prompt: string,
  customKey?: string
) {
  const effectiveKey = customKey || process.env.GROQ_API_KEY;
  if (effectiveKey && effectiveKey.trim().length > 5) {
    try {
      const client = getGroqClient(customKey);
      const completion = await client.chat.completions.create({
        model: groqVisionModel,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: {
                  url: `data:${mimeType};base64,${base64Image}`,
                },
              },
              {
                type: 'text',
                text: prompt,
              },
            ],
          },
        ],
        max_tokens: 1024,
        temperature: 0.2,
      });
      return completion.choices[0]?.message?.content || '';
    } catch (err) {
      if (!process.env.GEMINI_API_KEY) throw err;
    }
  }
  return geminiVision(base64Image, mimeType, prompt);
}

export default defaultGroq;
