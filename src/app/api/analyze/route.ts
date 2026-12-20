import { NextResponse } from 'next/server';
import { groqGenerate } from '@/lib/groq';
import { model as geminiModel } from '@/lib/gemini';
import { createClient } from '@/lib/supabase/server';
import { ThreatAnalysis } from '@/types/threats';

function buildHeuristicAnalysis(content: string, type: string): ThreatAnalysis {
  const lower = content.toLowerCase();
  const riskyParts: string[] = [];
  const patterns: string[] = [];
  let riskPoints = 0;

  const rules: Array<{ terms: string[]; weight: number; pattern: string }> = [
    {
      terms: ['limited time offer', 'act now', 'urgent', 'immediately', 'expires today', 'last chance'],
      weight: 22,
      pattern: 'Artificial Urgency',
    },
    {
      terms: ['click here', 'click', 'verify your account', 'confirm your identity', 'login now', 'update kyc'],
      weight: 20,
      pattern: 'Phishing Call-to-Action',
    },
    {
      terms: ['congratulations', 'you have won', 'winner', 'claim your prize', 'free gift', 'lottery', 'jackpot'],
      weight: 25,
      pattern: 'Reward / Giveaway Bait',
    },
    {
      terms: ['otp', 'password', 'pin', 'cvv', 'bank account', 'upi', 'ssn', 'seed phrase'],
      weight: 30,
      pattern: 'Credential / Financial Harvesting',
    },
    {
      terms: ['registration fee', 'training fee', 'guaranteed income', 'work from home', 'no interview'],
      weight: 22,
      pattern: 'Recruitment Scam Indicators',
    },
  ];

  for (const rule of rules) {
    let matchedRule = false;
    for (const term of rule.terms) {
      if (lower.includes(term)) {
        riskyParts.push(term);
        matchedRule = true;
      }
    }
    if (matchedRule) {
      riskPoints += rule.weight;
      patterns.push(rule.pattern);
    }
  }

  // Excessive punctuation / all-caps shouting / spammy repetition
  const exclamationCount = (content.match(/!/g) || []).length;
  const upperLetters = (content.match(/[A-Z]/g) || []).length;
  const totalLetters = (content.match(/[a-zA-Z]/g) || []).length;
  if (exclamationCount >= 3 || (totalLetters > 15 && upperLetters / totalLetters > 0.6)) {
    riskPoints += 18;
    patterns.push('Spam Formatting / Shouting');
  }

  if (type === 'url') {
    if (/\.(xyz|top|pw|monster|click|space|zip|mov|tk|ml|ga|cf|gq)\b/i.test(content)) {
      riskPoints += 30;
      patterns.push('High-Abuse TLD');
      riskyParts.push('Suspicious TLD');
    }
    if (/(g00gle|am4zon|micr0soft|paypa1|fac3book)/i.test(content)) {
      riskPoints += 40;
      patterns.push('Brand Typosquatting');
      riskyParts.push('Lookalike Domain');
    }
    if (/^http:\/\//i.test(content.trim())) {
      riskPoints += 15;
      patterns.push('Unencrypted HTTP');
    }
  }

  const trustScore = Math.max(5, Math.min(98, 95 - riskPoints));
  const riskLevel: ThreatAnalysis['riskLevel'] =
    trustScore <= 25 ? 'critical' : trustScore <= 50 ? 'high' : trustScore <= 75 ? 'medium' : 'low';
  const intent: ThreatAnalysis['intent'] =
    riskLevel === 'critical' || riskLevel === 'high'
      ? 'scam'
      : patterns.includes('Spam Formatting / Shouting') || patterns.includes('Reward / Giveaway Bait')
        ? 'marketing'
        : riskLevel === 'medium'
          ? 'unknown'
          : 'legit';

  const emotion = patterns.includes('Artificial Urgency')
    ? 'Urgency'
    : patterns.includes('Reward / Giveaway Bait')
      ? 'Greed / Excitement'
      : riskLevel === 'low'
        ? 'Neutral'
        : 'Suspicious Pressure';

  const uniqueRisky = Array.from(new Set(riskyParts));
  const uniquePatterns = Array.from(new Set(patterns));

  return {
    trustScore,
    riskLevel,
    analysis:
      uniquePatterns.length > 0
        ? `[Heuristic Sentinel Engine] Detected ${uniquePatterns.length} risk indicator(s): ${uniquePatterns.join(', ')}. Exercise caution before clicking links or sharing sensitive information. (Configure GROQ_API_KEY in .env.local for full LLM forensic reasoning.)`
        : '[Heuristic Sentinel Engine] No known spam, phishing, or urgency red flags matched in this content. (Configure GROQ_API_KEY in .env.local for full LLM forensic reasoning.)',
    intent,
    emotion,
    patterns: uniquePatterns,
    riskyParts: uniqueRisky,
  };
}

export async function POST(req: Request) {
  try {
    const customKey = req.headers.get('x-groq-api-key') || undefined;
    const { content, type, toolContext: customContext, skipSave } = await req.json();

    if (!content) {
      return NextResponse.json({ error: 'Content is required' }, { status: 400 });
    }

    let threatContext = customContext ? `${customContext} ` : "";
    if (type === 'message' || type === 'selection') {
      threatContext += "Focus on phishing, social engineering, urgency, recruitment scams, and OTP fraud. Check for suspicious phone numbers or sender handles. This is a user-selected text snippet from a website.";
    } else if (type === 'url') {
      const isSusTLD = /\.(xyz|top|pw|monster|click|space|zip|mov)$/i.test(content);
      const hasTyposquat = /(g00gle|am4zon|micr0soft|paypa1|fac3book)/i.test(content);

      threatContext += `Focus on:
      - Typosquatting (e.g., looks like a legit brand but misspelled). ${hasTyposquat ? "POSSIBLE TYPOSQUAT DETECTED." : ""}
      - Suspicious TLDs (e.g., .xyz, .top, .zip). ${isSusTLD ? "SUSPICIOUS TLD DETECTED." : ""}
      - Redirection layers (bit.ly, tinyurl) being used to mask destinations.
      - Brand impersonation in the path or subdomain.
      - Absence of proper SSL indicators in the domain string itself.`;
    } else if (type === 'file') {
      threatContext += "Focus on: Forensic analysis of document content. Look for fake invoice patterns, urgency-driven financial threats, 'unpaid bill' scams, fake HR/Recruitment offer letters, and requests for sensitive PII (SSN, Bank Details). Check for inconsistent branding or generic greetings.";
    }

    let analysis: ThreatAnalysis | null = null;
    const effectiveGroqKey = customKey || process.env.GROQ_API_KEY;
    const prompt = `
      You are "Cyber Sentinel," the advanced AI Threat Intelligence engine for DetectoAI.
      Analyze the following ${type} content for digital threats. ${threatContext}
      
      Content to analyze:
      "${content}"
      
      Response Format (STRICT JSON ONLY):
      {
        "trustScore": number (0-100, where 100 is perfectly safe),
        "riskLevel": "low" | "medium" | "high" | "critical",
        "analysis": "A high-fidelity forensic explanation of the risks found.",
        "intent": "scam" | "marketing" | "legit" | "unknown",
        "emotion": "Dominant emotional vector (e.g. Urgency, Fear, Professional, Neutral).",
        "patterns": ["List specific identified threat patterns (e.g. 'Social Engineering', 'Typosquatting')"],
        "riskyParts": ["Specific snippets from the content that triggered the alert"]
      }
    `;

    if (effectiveGroqKey && effectiveGroqKey.trim().length > 5) {
      try {
        const responseText = await groqGenerate(prompt, customKey);
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) {
          throw new Error("Failed to extract valid JSON from Groq response.");
        }
        analysis = JSON.parse(jsonMatch[0]);
      } catch (aiError) {
        console.warn('[analyze] Groq AI failed, checking Gemini fallback:', aiError);
      }
    }

    if (!analysis && process.env.GEMINI_API_KEY) {
      try {
        const gemResult = await geminiModel.generateContent(prompt);
        const gemText = gemResult.response.text();
        const jsonMatch = gemText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          analysis = JSON.parse(jsonMatch[0]);
        }
      } catch (gemError) {
        console.warn('[analyze] Gemini AI failed, using heuristic fallback:', gemError);
      }
    }

    if (!analysis) {
      analysis = buildHeuristicAnalysis(content, type || 'message');
    }

    if (!skipSave) {
      let dbType: string;
      const lowerType = type ? type.toLowerCase() : 'message';

      if (lowerType === 'url' || lowerType.includes('phishing') || lowerType.includes('link')) {
        dbType = 'url';
      } else if (lowerType === 'file' || lowerType.includes('screenshot')) {
        dbType = 'file';
      } else {
        dbType = 'message';
      }

      let userId: string | null = null;
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      if (supabaseUrl && !supabaseUrl.includes('placeholder.supabase.co')) {
        try {
          const supabase = await createClient();
          const { data: { user } } = await supabase.auth.getUser();
          userId = user?.id || null;

          const { error: dbError } = await supabase.from('scans').insert({
            type: dbType,
            input: content.substring(0, 5000),
            trust_score: analysis.trustScore,
            risk_level: analysis.riskLevel,
            analysis: analysis.analysis,
            intent: analysis.intent,
            emotion: analysis.emotion,
            patterns: analysis.patterns,
            risky_parts: analysis.riskyParts,
            user_id: userId
          });

          if (dbError) {
            console.error('Supabase save error:', dbError);
          }
        } catch (supabaseErr) {
          console.warn('Supabase persistence skipped (non-fatal):', supabaseErr);
        }
      }

      const webhookUrl = process.env.MAKE_WEBHOOK_URL;
      if (webhookUrl) {
        try {
          const webhookData = {
            timestamp: new Date().toISOString(),
            type: dbType,
            input: content.substring(0, 5000),
            trustScore: analysis.trustScore,
            riskLevel: analysis.riskLevel,
            analysis: analysis.analysis,
            intent: analysis.intent,
            emotion: analysis.emotion,
            patterns: analysis.patterns,
            riskyParts: analysis.riskyParts,
            userId,
            source: 'nulltrace-web'
          };

          const webhookResponse = await fetch(webhookUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(webhookData)
          });

          if (!webhookResponse.ok) {
            console.error('Webhook failed:', webhookResponse.status, webhookResponse.statusText);
          }
        } catch (webhookError) {
          console.error('Webhook error:', webhookError);
        }
      }
    }

    return NextResponse.json(analysis);
  } catch (error: any) {
    console.error('Detailed Analysis error:', error);
    return NextResponse.json({
      error: 'Failed to analyze content',
      details: error.message
    }, { status: 500 });
  }
}
