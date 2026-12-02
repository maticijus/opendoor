// A stub model: OpenAI-compatible streaming on loopback. No model is called and no key is
// needed. The visitor's last message picks the reply: "fail" an HTTP 401, "form" a widget,
// any other text a short answer.
// The CLI starts it for "opendoor check". To try a site by hand: node cli/stub-llm.mjs [port]
// and enter http://127.0.0.1:<port>/v1 as the router, any key, and the model gpt-4o-mini.
import http from "node:http";
import { once } from "node:events";
import { pathToFileURL } from "node:url";

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
};

const FORM = {
  version: 1,
  components: [
    {
      id: "intake", kind: "form", title: "Order details",
      schema: {
        type: "object", required: ["name"],
        properties: {
          name: { type: "string", title: "Name" },
          extras: { type: "array", title: "Extras", items: { enum: ["olives", "basil"] } },
        },
      },
    },
    { id: "pick", kind: "choice", title: "Pick a pizza", options: [{ title: "Margherita" }, { title: "Roasted Veg" }] },
  ],
};

function reply({ messages = [], tools = [] }) {
  const asked = messages.findLastIndex((message) => message.role === "user");
  const text = String(messages[asked]?.content || "");
  if (text.startsWith("fail")) return null;
  const answered = messages.slice(asked + 1).some((message) => message.role === "tool");
  const render = tools.map((tool) => tool.function.name).find((name) => name.includes("render_cruse"));
  if (text.startsWith("form") && !answered && render) {
    return { delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: render, arguments: JSON.stringify({ presentation: FORM }) } }] }, finish: "tool_calls" };
  }
  return { delta: { content: "Stub reply." }, finish: "stop" };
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
    let body;
    try { body = JSON.parse(raw); } catch { return json(400, { error: { message: "Stub: the body is not JSON" } }); }
    const answer = reply(body);
    if (!answer) return json(401, { error: { message: "Stub: invalid API key" } });
    response.writeHead(200, { ...HEADERS, "Content-Type": "text/event-stream" });
    const send = (delta, finish_reason) => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    send(answer.delta, null);
    send({}, answer.finish);
    return response.end("data: [DONE]\n\n");
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const port = Number(process.argv[2] || 8321);
  await startStubModel(port);
  console.log(`Stub model on http://127.0.0.1:${port}/v1. Stop it with Ctrl+C.`);
}
