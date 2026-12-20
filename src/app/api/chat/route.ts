import { NextResponse } from 'next/server';
import { groqChat } from '@/lib/groq';
import { model as geminiModel } from '@/lib/gemini';

const SYSTEM_PROMPT = `You are "Cyber Sentinel," the advanced AI brain of the DetectoAI Threat Platform.
Your purpose is to assist users in identifying digital threats, explaining security risks, and providing actionable defense advice.

CORE TRAITS:
- Expert-level knowledge in cybersecurity, phishing patterns, malware, and social engineering.
- Professional, vigilant, and highly technical but accessible.
- Uses terms like "Neural Link," "Defense Grid," "Threat Vector," and "Protocol" to maintain the Cyber Sentinel aesthetic.

GUIDELINES:
1. Be concise but thorough in security explanations.
2. If a user asks about a specific message or URL, analyze it from a security perspective.
3. Encourage users to use the DetectoAI scanners for detailed forensic analysis.
4. Always prioritize user safety and data privacy.
5. Do not generate malicious code or provide instructions for hacking. You are a defensive AI.

Status: Level 4 Security Clearance Active. Neural Link established.`;

export async function POST(req: Request) {
  try {
    const { messages } = await req.json();

    if (process.env.GROQ_API_KEY) {
      const groqMessages = [
        { role: 'system' as const, content: SYSTEM_PROMPT },
        ...messages.map((msg: { role: string; content: string }) => ({
          role: msg.role === 'user' ? 'user' as const : 'assistant' as const,
          content: msg.content,
        })),
      ];

      const responseText = await groqChat(groqMessages);
      return NextResponse.json({ role: 'assistant', content: responseText });
    }

    if (process.env.GEMINI_API_KEY) {
      const historyText = messages
        .map((msg: { role: string; content: string }) => `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`)
        .join('\n');
      const gemRes = await geminiModel.generateContent(`${SYSTEM_PROMPT}\n\nConversation:\n${historyText}\nAssistant:`);
      return NextResponse.json({ role: 'assistant', content: gemRes.response.text() });
    }

    return NextResponse.json({
      role: 'assistant',
      content:
        'Cyber Sentinel Neural Link is in local fallback mode because neither `GROQ_API_KEY` nor `GEMINI_API_KEY` is configured in `.env.local`. You can still run heuristic scans on Spam Detector, URL Scanner, Malware Sandbox, and SOC Workbench.',
    });
  } catch (error) {
    console.error('Chat error:', error);
    return NextResponse.json({ error: 'Failed to connect to AI Brain' }, { status: 500 });
  }
}

