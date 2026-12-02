// بذور: دالة الخادم اللي تكلّم Claude بالنيابة عن المستخدمين.
// مفتاح Claude محفوظ كسرّ في Supabase (ANTHROPIC_API_KEY) وما يوصل للجوال أبداً.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
// حدود الاستخدام لكل مستخدم في اليوم
const LIMITS: Record<string, number> = { title: 40, plan: 8 };
const MODELS: Record<string, string> = { title: "claude-haiku-5-5", plan: "claude-sonnet-5-5" };

const TITLE_SYS =
  'You title groups of short personal notes (ideas). For each group, write one short, specific title of 2 to 5 words that captures what its notes have in common. Write each title in the language most of that group\'s notes use: Arabic (clear, simple, Gulf-friendly) or English. No quotes, emojis or trailing punctuation. Reply with JSON only, exactly {"titles":["...", "..."]}, one title per group, in order.';
const PLAN_SYS =
  'You help a person turn a cluster of their own loose ideas into something they can actually achieve. The notes were written over time, in Gulf Arabic dialect, Arabic or English. First decide whether, together, they express a goal clear enough to plan. Reply with JSON only: {"ready":true|false,"goal":"the goal in one short sentence, in the person\'s own framing","next":"the very first small action they can do today","steps":[{"t":"short action title","d":"one or two sentences on how to do it"}],"ask":["question","..."]}. If ready is true: 4 to 7 concrete, ordered, realistic steps, with rough timing where useful, building on what the notes already say; ask may hold up to 2 optional questions. If ready is false: give your best guess at the goal, steps can be empty, and ask holds 2 or 3 short questions whose answers would make the goal plannable. Write everything in the language most of the notes use (for Arabic: clear, simple, Gulf-friendly). Do not invent facts about the person. Where a money, health or legal decision depends on their specifics, include a step to check with a qualified professional.';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });
const str = (x: unknown, n: number) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, n);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    let svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!svc) { try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); svc = k.default || Object.values(k)[0] || ""; } catch { /* ignore */ } }
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, svc as string);
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: "unauthorized" }, 401);

    const body = await req.json();
    const task = body?.task;
    if (!(task in LIMITS)) return json({ error: "bad_task" }, 400);

    let prompt = "";
    if (task === "title") {
      const groups = Array.isArray(body.groups) ? body.groups.slice(0, 15) : [];
      if (!groups.length) return json({ error: "empty" }, 400);
      prompt = groups.map((g: unknown, i: number) =>
        `Group ${i + 1}:\n` + (Array.isArray(g) ? g : []).slice(0, 12).map((t) => "- " + str(t, 220)).join("\n")
      ).join("\n\n");
    } else {
      const notes = Array.isArray(body.notes) ? body.notes.slice(-20) : [];
      if (!notes.length) return json({ error: "empty" }, 400);
      prompt = `Group title: ${str(body.title, 60)}\nNotes (oldest first):\n` +
        notes.map((n: { days?: number; text?: string }) => `- (${Math.max(0, Math.round(Number(n?.days) || 0))} days ago) ${str(n?.text, 500)}`).join("\n");
    }

    const key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) return json({ error: "no_key" }, 503);

    const day = new Date().toISOString().slice(0, 10);
    const { data: row } = await admin.from("usage").select("n").eq("user_id", user.id).eq("day", day).eq("task", task).maybeSingle();
    const used = row?.n ?? 0;
    if (used >= LIMITS[task]) return json({ error: "limit", limit: LIMITS[task] }, 429);
    await admin.from("usage").upsert({ user_id: user.id, day, task, n: used + 1 });

    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODELS[task],
        max_tokens: task === "plan" ? 1600 : 600,
        system: task === "plan" ? PLAN_SYS : TITLE_SYS,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!r.ok) return json({ error: "claude", status: r.status, detail: (await r.text()).slice(0, 300) }, 502);
    const d = await r.json();
    const text = (d.content || []).map((c: { text?: string }) => c.text || "").join("");
    const out = JSON.parse((text.match(/\{[\s\S]*\}/) || ["{}"])[0]);
    return json({ ...out, used: used + 1, limit: LIMITS[task] });
  } catch (e) {
    return json({ error: "server", detail: String(e).slice(0, 200) }, 500);
  }
});
