import { NextResponse } from "next/server";
import { getPythonBackendUrl } from "@/lib/backend";

interface SubdomainItem {
  host: string;
  status: string;
  https: boolean;
  response: number | null;
  risk: string;
}

function normalizeDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .split(":")[0]
    .replace(/^www\./, "");
}

async function checkHostLive(host: string): Promise<SubdomainItem> {
  let risk = "Medium";
  if (/(admin|administrator|cpanel|dashboard|portal)/.test(host)) {
    risk = "High";
  } else if (/(dev|test|beta|staging|demo|sandbox)/.test(host)) {
    risk = "Medium";
  } else if (/(mail|smtp|imap|pop3)/.test(host)) {
    risk = "Low";
  }

  try {
    const r = await fetch(`https://${host}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(2500),
    });
    if (risk === "Medium") risk = "Low";
    return { host, status: "Live", https: true, response: r.status, risk };
  } catch {
    try {
      const r = await fetch(`http://${host}`, {
        method: "HEAD",
        signal: AbortSignal.timeout(2500),
      });
      if (risk !== "High") risk = "High";
      return { host, status: "Live", https: false, response: r.status, risk };
    } catch {
      return { host, status: "Inactive", https: false, response: null, risk };
    }
  }
}

async function nodeSubdomainFallback(domain: string) {
  const found = new Set<string>();

  const [crtRes, htRes] = await Promise.allSettled([
    fetch(`https://crt.sh/?q=%.${encodeURIComponent(domain)}&output=json`, {
      signal: AbortSignal.timeout(8000),
    }),
    fetch(`https://api.hackertarget.com/hostsearch/?q=${encodeURIComponent(domain)}`, {
      signal: AbortSignal.timeout(8000),
    }),
  ]);

  if (crtRes.status === "fulfilled" && crtRes.value.ok) {
    try {
      const data = (await crtRes.value.json()) as Array<{ name_value?: string }>;
      for (const entry of data) {
        for (const part of (entry.name_value || "").split("\n")) {
          const clean = part.trim().toLowerCase();
          if (clean && !clean.startsWith("*") && clean.endsWith(domain) && clean !== domain) {
            found.add(clean);
          }
        }
      }
    } catch {
      // ignore malformed crt.sh payload
    }
  }

  if (htRes.status === "fulfilled" && htRes.value.ok) {
    try {
      const text = await htRes.value.text();
      for (const line of text.trim().split("\n")) {
        const sub = line.split(",")[0]?.trim().toLowerCase();
        if (sub && sub.endsWith(domain) && sub !== domain) {
          found.add(sub);
        }
      }
    } catch {
      // ignore
    }
  }

  // Always check common subdomain prefixes if OSINT feeds are rate-limited
  if (found.size === 0) {
    for (const prefix of ["www", "mail", "portal", "api", "dev", "admin", "lms", "erp"]) {
      found.add(`${prefix}.${domain}`);
    }
  }

  const list = Array.from(found).sort().slice(0, 40);
  const results = await Promise.all(list.map(checkHostLive));
  const filtered = results.filter((item) => item.status === "Live" || found.size > 8);
  const finalResults = filtered.length > 0 ? filtered : results;
  const liveCount = finalResults.filter((s) => s.status === "Live").length;

  return {
    domain,
    totalSubdomains: finalResults.length,
    liveSubdomains: liveCount,
    deadSubdomains: finalResults.length - liveCount,
    subdomains: finalResults,
  };
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const target = normalizeDomain(body?.target || "");

    if (!target) {
      return NextResponse.json({ error: "Domain name is required" }, { status: 400 });
    }

    try {
      const response = await fetch(`${getPythonBackendUrl()}/api/subdomains`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
        signal: AbortSignal.timeout(15000),
      });

      if (response.ok) {
        const data = await response.json();
        return NextResponse.json(data);
      }
    } catch {
      console.warn("[Subdomains Route] Python backend unreachable, using Node OSINT fallback.");
    }

    const fallbackData = await nodeSubdomainFallback(target);
    return NextResponse.json(fallbackData);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : "Internal Server Error";
    console.error("[Subdomains Route Error]:", error);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
