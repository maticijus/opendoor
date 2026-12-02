// A scripted model for the site e2e: OpenAI-compatible streaming on loopback. It picks one
// step from what the agent can call and what the request says, so every agent in the
// chain (the caller's, Open Door's, the demo's) runs on the same stub. No model is called.
// A tool result is passed on as text, so findings and fix text reach the chat as the tools
// gave them.
import http from "node:http";
import { once } from "node:events";

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
};

// What a tool result says, as plain text: the report a check returns, else the text an
// agent returned (the runtime wraps it as {"cruse":1,"text":...}), else the content.
function readable(content) {
  try {
    const value = JSON.parse(content);
    if (typeof value?.result?.report === "string") return value.result.report;
    // The drop-in's check gives findings with fix text and no report line.
    if (Array.isArray(value?.result?.findings)) return value.result.findings.map((item) => `${item.id}: ${item.fix}`).join("\n") || "No findings.";
    if (typeof value?.report === "string") return value.report;
    if (typeof value?.text === "string") return readable(value.text);
  } catch {
    // Plain text.
  }
  return content;
}

const call = (index, name, args) => ({ index, id: `call_${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } });

// Which agent is asking: Open Door's four agents say who they are in their instructions.
function role(system) {
  if (/You are the assistant on the Open Door website/.test(system)) return "guide";
  if (/You help the Open Door assistant run checks/.test(system)) return "checker";
  if (/You help the Open Door assistant with fix text/.test(system)) return "fixer";
  if (/You help the Open Door assistant with the demo site/.test(system)) return "demo";
  return "other";
}

// Returns {calls} to make tool calls, or {text} to answer.
export function step({ messages = [], tools = [] }) {
  const asked = messages.findLastIndex((message) => message.role === "user");
  const text = String(messages[asked]?.content || "");
  const results = messages.slice(asked + 1).filter((message) => message.role === "tool");
  if (results.length) return { text: results.map((message) => readable(String(message.content))).join("\n") };
  if (text.startsWith("fail")) return null;
  const names = tools.map((tool) => tool.function.name);
  const has = (part) => names.find((name) => name.includes(part));
  const request = text.slice(0, 120);
  switch (role(String(messages[0]?.content || ""))) {
    case "guide":
      if (/fix for/i.test(text)) return { calls: [call(0, "fix_writer", { request })] };
      if (/demo/i.test(text)) return { calls: [call(0, "demo_asker", { request: /twice/i.test(text) ? "Ask twice." : "What do you offer?" })] };
      if (/check/i.test(text)) return { calls: [call(0, "interface_checker", { request })] };
      return { text: "Stub reply." };
    case "checker":
      const base = text.match(/\bfolder (https?:\/\/\S+)/)?.[1];
      // A model passes on the folder address when the request gives one.
      return { calls: [call(0, /this page|own/i.test(text) ? "website_check_assistant" : "website_check_agent_interface", base ? { base } : {})] };
    case "fixer":
      return { calls: [call(0, "website_get_fix_text", { ids: [...new Set(text.match(/\b(?:D\d+|CONSENT|F\d)\b/g) || [])] })] };
    case "demo": {
      // The partner is the one tool that is neither a website action nor the runtime's own.
      const demo = names.find((name) => !name.startsWith("website_") && name !== "render_cruse");
      if (!demo) return { text: "No demo tool." };
      return { calls: /twice/i.test(text) ? [call(0, demo, { request: "Menu?" }), call(1, demo, { request: "Hours?" })] : [call(0, demo, { request })] };
    }
    default:
      // The caller's own agent: asked to check, it asks Open Door.
      if (/with the script/i.test(text) && has("website_check_assistant")) return { calls: [call(0, "website_check_assistant", {})] };
      if (/check this assistant/i.test(text) && has("open_door")) return { calls: [call(0, has("open_door"), { request })] };
      return { text: "Stub reply." };
  }
}

export async function startStubModel(port) {
  const server = http.createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const path = new URL(request.url, "http://stub").pathname;
    const json = (status, body) => response.writeHead(status, { ...HEADERS, "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (request.method === "OPTIONS") return response.writeHead(204, HEADERS).end();
    if (path === "/v1/models") return json(200, { object: "list", data: [{ id: "gpt-4o-mini" }] });
    if (path !== "/v1/chat/completions") return json(404, {});
    const answer = step(JSON.parse(raw));
    if (!answer) return json(401, { error: { message: "Stub: invalid API key" } });
    response.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream" });
    const send = (delta, finish_reason) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    if (answer.calls) {
      send({ tool_calls: answer.calls }, null);
      send({}, "tool_calls");
    } else {
      send({ content: answer.text }, null);
      send({}, "stop");
    }
    return response.end("data: [DONE]\n\n");
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}
