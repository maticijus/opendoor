// A scripted model for the section 6 checks: OpenAI-compatible streaming on loopback.
// Every agent in a test says who it is with a [[agent:name]] marker in its instructions.
// The visitor's words pick one step. Every request is kept in `log` for the tests to read.
import http from "node:http";
import { once } from "node:events";

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
};

// What a tool result says as plain text: an agent's text (the runtime wraps it as
// {"cruse":1,"text":...}), the result of a site action, or the content as it is.
function readable(content) {
  try {
    const value = JSON.parse(content);
    if (typeof value?.text === "string") return readable(value.text);
    if (value?.result !== undefined) return JSON.stringify(value.result);
  } catch {
    // Plain text.
  }
  return content;
}

const call = (index, name, args) => ({ index, id: `call_${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } });

// Returns {calls}, {text}, or null for an HTTP 401.
export function step({ messages = [], tools = [] }) {
  const system = String(messages[0]?.content || "");
  const agent = /\[\[agent:(\w+)\]\]/.exec(system)?.[1] || "none";
  const asked = messages.findLastIndex((message) => message.role === "user");
  const text = String(messages[asked]?.content || "");
  const results = messages.slice(asked + 1).filter((message) => message.role === "tool");
  const names = tools.map((tool) => tool.function.name);
  const find = (part) => names.find((name) => name.includes(part));
  if (results.length) return { text: results.map((message) => readable(String(message.content))).join("\n") };
  if (text.startsWith("fail")) return null;
  const request = text.slice(0, 120);
  switch (agent) {
    case "guide": {
      // "ask X" calls the one tool whose name holds X, "ask X twice" calls it two times.
      const target = /^ask (\w+)/.exec(text)?.[1];
      const name = target && find(target);
      if (name) {
        const times = /twice/.test(text) ? 2 : 1;
        return { calls: Array.from({ length: times }, (_, index) => call(index, name, { request: `Question ${index + 1}` })) };
      }
      return { text: target ? `No tool named ${target}.` : "Stub reply." };
    }
    case "helper": {
      const state = find("website_get_restaurant_state");
      return state ? { calls: [call(0, state, {})] } : { text: "No site action." };
    }
    case "peer_front": return { text: "Peer answer." };
    case "other_front": return { text: "Other network answer." };
    case "back_front": return { text: `Back peer answer. Tools: ${names.join(",") || "none"}.` };
    default: return { text: "Stub reply." };
  }
}

// Starts the model. `log` holds one entry per chat request: the key the request carried,
// the model name, the agent that asked, the tool names it was offered and the whole body.
export async function startModel(port) {
  const log = [];
  const server = http.createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const path = new URL(request.url, "http://stub").pathname;
    const json = (status, body) => response.writeHead(status, { ...HEADERS, "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (request.method === "OPTIONS") return response.writeHead(204, HEADERS).end();
    if (path === "/v1/models") return json(200, { object: "list", data: [{ id: "gpt-4o-mini" }] });
    if (path !== "/v1/chat/completions") return json(404, {});
    const body = JSON.parse(raw);
    log.push({
      authorization: request.headers.authorization || "",
      model: body.model,
      agent: /\[\[agent:(\w+)\]\]/.exec(String(body.messages?.[0]?.content || ""))?.[1] || "none",
      tools: (body.tools || []).map((tool) => tool.function.name),
      raw,
    });
    const answer = step(body);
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
  return { log, close: () => server.close() };
}
